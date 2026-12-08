// An offline runner for API workflow files (Workflow.json), so a workflow's
// behaviour can be tested without the cloud. It covers the constructs these
// workflows use and nothing more; anything else fails loudly.
//
//   runWorkflow(workflow, input, http)          -> the Response value
//   runWorkflowDetailed(workflow, input, http, options)  -> { output, context, calls, waits, elapsedMs }
//     calls: one entry per connector call, { task, connector, endpoint, method,
//     bodyParameters }, with `with` evaluated: method/endpoint are the connector
//     operation's (POST /http-request), bodyParameters.method is what Orchestrator gets
//     waits: one entry per Wait task, { task, ms, afterCalls } (afterCalls = calls made before it)
//     options.clock: { startMs, callMs } runs the workflow on a virtual clock: Date.now()
//     starts at startMs, each connector call adds callMs and each Wait its duration, so
//     runtime ceilings and wait budgets can be tested without waiting. elapsedMs is the
//     virtual time the run took (0 without a clock).
//   httpError(statusCode, statusText, body)     -> an Error for `http` to throw
//
// `http(req)` stands in for Orchestrator behind the connector. It receives
// { method, url, headers, query } from the connector step's bodyParameters and
// returns { statusCode, content, headers? }, or throws.
//
// Supported: `do` sequences (and #Wrapper/#Then/#Else/#Body blocks), `set`
// (Assign), `run.script` (JavaScript), `switch` with `then` jumps (If),
// `try`/`catch`, `for` (ForEach, and DoWhile when `doWhile` is set), `break`,
// `wait` (no delay; recorded, and timed on the virtual clock), connector `call: "UiPath.IntSvc"` (routed to `http`),
// `response`, `${...}` expressions and templates, `output.as` and `export.as`.
//
// Semantics, as the runtime is understood:
// - An expression is a whole-string `${...}`, evaluated as JavaScript; a string
//   with `${...}` parts among other text is a template; anything else is a literal.
//   `export.as` is an expression with or without the `${...}` wrapper.
// - Expressions see $context, $workflow ({ input, definition }), $input (the
//   previous task's output), $output (export.as and output.as only), the catch
//   binding ($<catch.as>) and the loop bindings ($<for.each>, $<for.at>).
// - A script sees the same scope as globals. `run.script.arguments` is ignored, as
//   the runtime ignores it (the uipath-api-workflow skill documents this: it is
//   Studio Web scaffolding only). A script reading a name outside the scope fails.
// - export.as reads the task's raw output; output.as turns it into the value the
//   next task receives as $input and the enclosing block returns.
// - The catch binding is a ProblemDetails-shaped object, as the runtime documents
//   it: { type, title, detail, status, originatingTaskName, data? } and no
//   .message. For a failed connector call (ASSUMPTION on the exact text, matching
//   the documented "Failed to execute HTTP call to <URL>: HTTP Status: <STATUS>"):
//     title  'Failed to execute HTTP call to /odata/Jobs: HTTP Status: 403 - Forbidden {"message":"You are not authorized","errorCode":0}'
//     detail the title plus a stack line
//     status the HTTP status
//     data   { cause: { statusCode, message: <response body text> } }
//   Any other failure (network error, script error): title
//   'Worker operation failed: <message>', status 500, no data.
const MAX_LOOP = 10000;

class EndSignal {
  constructor(value) { this.value = value; }
}
class BreakSignal {}

export function httpError(statusCode, statusText, body) {
  const err = new Error(`HTTP ${statusCode}`);
  err.statusCode = statusCode;
  err.statusText = statusText || "";
  err.body = body;
  return err;
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const own = (o, k) => isObject(o) && Object.prototype.hasOwnProperty.call(o, k);

// Index just past the `}` that closes the `{` at `start`, skipping quoted text.
function closeOf(text, start) {
  let depth = 1;
  for (let i = start + 1; i < text.length; i++) {
    const c = text[i];
    if (c === "'" || c === '"' || c === "`") {
      for (i++; i < text.length && text[i] !== c; i++) if (text[i] === "\\") i++;
      continue;
    }
    if (c === "{") depth++;
    if (c === "}" && --depth === 0) return i + 1;
  }
  throw new Error(`unclosed \${ in expression: ${text.slice(0, 120)}`);
}

function js(code, scope) {
  const names = Object.keys(scope);
  let fn;
  try {
    fn = new Function(...names, `"use strict";\nreturn (${code}\n);`);
  } catch (e) {
    throw new Error(`expression does not parse (${e.message}): ${code.slice(0, 200)}`);
  }
  return fn(...names.map((n) => scope[n]));
}

function evaluate(value, scope) {
  if (typeof value !== "string" || value.indexOf("${") === -1) return value;
  const first = value.indexOf("${");
  const end = closeOf(value, first + 1);
  if (first === 0 && end === value.length) return js(value.slice(2, -1), scope);
  let out = "";
  let i = 0;
  while (i < value.length) {
    const at = value.indexOf("${", i);
    if (at === -1) { out += value.slice(i); break; }
    const close = closeOf(value, at + 1);
    out += value.slice(i, at) + String(js(value.slice(at + 2, close - 1), scope));
    i = close;
  }
  return out;
}

function evaluateDeep(value, scope) {
  if (typeof value === "string") return evaluate(value, scope);
  if (Array.isArray(value)) return value.map((v) => evaluateDeep(v, scope));
  if (isObject(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = evaluateDeep(v, scope);
    return out;
  }
  return value;
}

function expression(text, scope) {
  const t = text.trim();
  if (t.startsWith("${") && closeOf(t, 1) === t.length) return js(t.slice(2, -1), scope);
  return js(t, scope);
}

function toWorkflowError(err) {
  const task = err && err.originatingTaskName ? err.originatingTaskName : "";
  if (err && typeof err.statusCode === "number") {
    const body = err.body === undefined ? "" : typeof err.body === "string" ? err.body : JSON.stringify(err.body);
    const title = `Failed to execute HTTP call to ${err.url || ""}: HTTP Status: ${err.statusCode} - ${err.statusText || ""} ${body}`.trim();
    return {
      type: "https://tools.ietf.org/html/rfc9110#section-15.5",
      title,
      detail: `${title}\n    at ${task || "task"}`,
      status: err.statusCode,
      originatingTaskName: task,
      data: { cause: { statusCode: err.statusCode, message: body } },
    };
  }
  const title = `Worker operation failed: ${err && err.message ? err.message : String(err)}`;
  return {
    type: "https://tools.ietf.org/html/rfc9110#section-15.6.1",
    title,
    detail: `${title}\n    at ${task || "task"}`,
    status: 500,
    originatingTaskName: task,
  };
}

const waitMs = (w) => {
  if (!isObject(w)) throw new Error("wait must be an object of minutes, seconds and milliseconds");
  for (const k of ["minutes", "seconds", "milliseconds"]) {
    if (!Number.isInteger(w[k]) || w[k] < 0) throw new Error(`wait.${k} must be a whole number of 0 or more`);
  }
  return w.minutes * 60000 + w.seconds * 1000 + w.milliseconds;
};

export function runWorkflowDetailed(workflow, input, http, options = {}) {
  const state = {
    context: {},
    workflow: { input: input === undefined ? {} : input, definition: workflow },
    calls: [],
    waits: [],
  };
  const clock = options.clock ? { now: options.clock.startMs ?? Date.UTC(2026, 0, 1), callMs: options.clock.callMs ?? 0 } : null;
  const startedAt = clock ? clock.now : 0;
  const realNow = Date.now;
  if (clock) Date.now = () => clock.now;

  const scopeOf = (bindings, extra) => Object.assign({
    $context: state.context, $workflow: state.workflow,
  }, bindings, extra);

  const kindOf = (name, task) => {
    for (const k of ["response", "call", "run", "try", "for", "switch", "break", "wait", "do", "set"]) if (own(task, k)) return k;
    throw new Error(`unsupported task ${name}: keys ${Object.keys(task).join(", ")}`);
  };

  // Runs one task; returns { output, jump } where jump is a `then` directive.
  function runTask(name, task, $input, bindings) {
    const scope = scopeOf(bindings, { $input });
    const kind = kindOf(name, task);
    let raw;
    let jump = task.then;
    switch (kind) {
      case "set":
        raw = isObject(task.set) ? evaluateDeep(task.set, scope) : evaluate(task.set, scope);
        break;
      case "run": {
        if (!isObject(task.run.script)) throw new Error(`unsupported run in ${name}`);
        const names = Object.keys(scope);
        const fn = new Function(...names, task.run.script.code);
        raw = fn(...names.map((n) => scope[n]));
        break;
      }
      case "do":
        raw = runList(task.do, $input, bindings);
        break;
      case "switch": {
        jump = undefined;
        for (const c of task.switch) {
          if (own(c, "case") && evaluate(c.case.when, scope)) { jump = c.case.then; break; }
          if (own(c, "default")) { jump = c.default.then; break; }
        }
        raw = $input;
        break;
      }
      case "try":
        try {
          raw = runList(task.try, $input, bindings);
        } catch (e) {
          if (e instanceof EndSignal || e instanceof BreakSignal) throw e;
          const as = task.catch && task.catch.as;
          if (!as) throw new Error(`${name}: catch.as is missing`);
          raw = runList(task.catch.do || [], $input, Object.assign({}, bindings, { ["$" + as]: toWorkflowError(e) }));
        }
        break;
      case "for": {
        const items = evaluate(task.for.in, scope);
        if (!Array.isArray(items)) throw new Error(`${name}: for.in is not an array`);
        const each = task.for.each ? "$" + task.for.each : null;
        const at = task.for.at ? "$" + task.for.at : null;
        const bind = (item, index) => {
          const b = Object.assign({}, bindings);
          if (each) b[each] = item;
          if (at) b[at] = index;
          return b;
        };
        raw = undefined;
        try {
          if (own(task, "doWhile")) {
            for (let i = 0; ; i++) {
              if (i >= MAX_LOOP) throw new Error(`${name}: DoWhile ran ${MAX_LOOP} times`);
              raw = runList(task.do, $input, bind(items[0], i));
              if (!evaluate(task.doWhile, scopeOf(bind(items[0], i), { $input: raw }))) break;
            }
          } else {
            for (let i = 0; i < items.length; i++) raw = runList(task.do, $input, bind(items[i], i));
          }
        } catch (e) {
          if (!(e instanceof BreakSignal)) throw e;
        }
        break;
      }
      case "call": {
        if (task.call !== "UiPath.IntSvc") throw new Error(`unsupported call ${task.call} in ${name}`);
        const w = evaluateDeep(task.with, scope);
        const body = w.bodyParameters || {};
        const req = { method: body.method, url: body.url, headers: body.headers || {}, query: body.query || {} };
        state.calls.push({ task: name, connector: w.connector, endpoint: w.endpoint, method: w.method, bodyParameters: body });
        if (clock) clock.now += clock.callMs;
        if (typeof http !== "function") throw new Error(`${name}: no http callback`);
        let res;
        try {
          res = http(req);
        } catch (e) {
          if (e && typeof e === "object" && typeof e.statusCode === "number" && !e.url) e.url = req.url;
          throw e;
        }
        raw = { statusCode: res.statusCode, headers: res.headers || {}, content: res.content, request: req };
        break;
      }
      case "response":
        throw new EndSignal(evaluate(task.response, scope));
      case "break":
        if (String(task.break) === "true") throw new BreakSignal();
        raw = $input;
        break;
      case "wait": {
        const ms = waitMs(task.wait);
        state.waits.push({ task: name, ms, afterCalls: state.calls.length });
        if (clock) clock.now += ms;
        raw = $input;
        break;
      }
    }
    let output = raw;
    if (task.output && typeof task.output.as === "string") output = evaluate(task.output.as, scopeOf(bindings, { $input, $output: raw }));
    if (task.export && typeof task.export.as === "string") {
      state.context = expression(task.export.as, scopeOf(bindings, { $input, $output: raw }));
    }
    return { output, jump };
  }

  function runList(list, $input, bindings) {
    if (!Array.isArray(list)) throw new Error("a do block must be an array");
    const keys = list.map((step) => {
      const k = Object.keys(step);
      if (k.length !== 1) throw new Error(`a step must have one key: ${k.join(", ")}`);
      return k[0];
    });
    let last = $input;
    let current = $input;
    let i = 0;
    while (i < list.length) {
      const name = keys[i];
      let result;
      try {
        result = runTask(name, list[i][name], current, bindings);
      } catch (e) {
        if (e instanceof EndSignal || e instanceof BreakSignal) throw e;
        const err = e instanceof Error ? e : new Error(String(e));
        if (!err.originatingTaskName) err.originatingTaskName = name;
        throw err;
      }
      const { output, jump } = result;
      last = output;
      current = output;
      if (jump === undefined || jump === "continue") { i++; continue; }
      if (jump === "exit") return last;
      if (jump === "end") throw new EndSignal(last);
      const target = keys.indexOf(jump);
      if (target === -1) throw new Error(`${name}: then target ${jump} is not in the same block`);
      i = target;
    }
    return last;
  }

  let output;
  try {
    output = runList(workflow.do, state.workflow.input, {});
  } catch (e) {
    if (!(e instanceof EndSignal)) throw e;
    output = e.value;
  } finally {
    Date.now = realNow;
  }
  return { output, context: state.context, calls: state.calls, waits: state.waits, elapsedMs: clock ? clock.now - startedAt : 0 };
}

export function runWorkflow(workflow, input, http) {
  return runWorkflowDetailed(workflow, input, http).output;
}
