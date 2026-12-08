// Checks scripts/generate-tools.mjs and what it writes: one API workflow project
// per spec tool (Workflow.json, entry-points.json, project.uiproj, bindings_v2.json)
// and one agent tool resource per tool. The committed files must match the
// generator byte for byte, bind the Orchestrator connection by resource key only,
// send nothing but GET, and behave correctly when run offline through
// tests/lib/workflow-harness.mjs with a fake HTTP step.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const generatorPath = path.join(root, "scripts", "generate-tools.mjs");
const harnessPath = path.join(root, "tests", "lib", "workflow-harness.mjs");

let failures = 0;
let checks = 0;
const check = (ok, msg) => { checks++; if (!ok) { failures++; console.error(`FAIL: ${msg}`); } };
const show = (r) => String(JSON.stringify(r)).slice(0, 400);

for (const p of [generatorPath, harnessPath, path.join(root, "tools", "workflow.template.json")]) {
  if (!fs.existsSync(p)) {
    console.error(`FAIL: ${p} is missing`);
    process.exit(1);
  }
}

const gen = await import(pathToFileURL(generatorPath).href);
const { runWorkflow, runWorkflowDetailed, httpError } = await import(pathToFileURL(harnessPath).href);
const spec = JSON.parse(fs.readFileSync(path.join(root, "spec", "orchestrator-objects.json"), "utf8"));
const names = spec.tools.map((t) => t.name);
const byName = Object.fromEntries(spec.tools.map((t) => [t.name, t]));
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PROJECT_FILES = ["Workflow.json", "entry-points.json", "project.uiproj", "bindings_v2.json"];
const resourceRel = (name) => path.join("Orchestrator Assistant", "resources", name, "resource.json");

// ---- exports ----
check(typeof gen.CONNECTION_KEY === "string" && UUID.test(gen.CONNECTION_KEY), `CONNECTION_KEY is a UUID: ${gen.CONNECTION_KEY}`);
check(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(gen.CONNECTION_KEY), "CONNECTION_KEY is a v4 UUID");
check(typeof gen.toolResourceId === "function", "toolResourceId is exported");
const ids = names.map((n) => gen.toolResourceId(n));
for (const id of ids) check(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id), `toolResourceId gives a v5-style UUID: ${id}`);
check(new Set(ids).size === ids.length, "toolResourceId differs per tool");
check(gen.toolResourceId("Get_Jobs") === gen.toolResourceId("Get_Jobs"), "toolResourceId is deterministic");
check(!ids.includes(gen.CONNECTION_KEY), "tool ids differ from CONNECTION_KEY");

// ---- files exist, --check passes ----
check(spec.tools.length === 13, "spec has 13 tools");
for (const n of names) {
  check(/^Get_/.test(n), `${n} is a Get_ tool`);
  for (const f of PROJECT_FILES) check(fs.existsSync(path.join(root, n, f)), `${n}/${f} exists`);
  check(fs.existsSync(path.join(root, resourceRel(n))), `${resourceRel(n)} exists`);
}
const dirs = fs.readdirSync(root).filter((d) => /^Get_/.test(d) && fs.statSync(path.join(root, d)).isDirectory());
check(isDeepStrictEqual(dirs.sort(), names.concat(gen.HAND_WRITTEN_GET_TOOLS).sort()), `Get_* folders are exactly the spec tools and the hand-written ones: ${dirs.join(", ")}`);
const run = spawnSync(process.execPath, [generatorPath, "--check"], { encoding: "utf8" });
check(run.status === 0, `generate-tools.mjs --check exits 0 (got ${run.status}): ${run.stderr || run.stdout}`);

// --check must notice a stale file.
{
  const victim = path.join(root, "Get_Folders", "project.uiproj");
  const original = fs.readFileSync(victim);
  try {
    fs.writeFileSync(victim, Buffer.concat([original, Buffer.from(" ")]));
    const stale = spawnSync(process.execPath, [generatorPath, "--check"], { encoding: "utf8" });
    check(stale.status === 1, `--check exits 1 on a stale file (got ${stale.status})`);
    check(/Get_Folders/.test(stale.stderr), `--check names the stale file: ${stale.stderr}`);
  } finally {
    fs.writeFileSync(victim, original);
  }
}

// ---- no connection id, no non-GET method, no banned names ----
const generatedFiles = [];
for (const n of names) {
  for (const f of PROJECT_FILES) generatedFiles.push(path.join(n, f));
  generatedFiles.push(resourceRel(n));
}
// Every "method" key must be GET. The one exception is the connector envelope: the
// Orchestrator connector's own /http-request operation is always invoked with POST,
// and the method it sends to Orchestrator is bodyParameters.method, which must be GET.
const methodsIn = (node, trail, out) => {
  if (Array.isArray(node)) { node.forEach((v, i) => methodsIn(v, trail.concat(i), out)); return out; }
  if (node === null || typeof node !== "object") return out;
  for (const [k, v] of Object.entries(node)) {
    if (k === "method") out.push({ trail: trail.concat(k), value: v, holder: node });
    methodsIn(v, trail.concat(k), out);
  }
  return out;
};
for (const rel of generatedFiles) {
  const text = fs.readFileSync(path.join(root, rel), "utf8");
  if (rel.endsWith("Workflow.json")) {
    // Every connectionId is the binding key (CONNECTION_KEY), directly above a connectionResourceId of the same value.
    const ids = [...text.matchAll(/"connectionId": "([^"]*)",\s*"connectionResourceId": "([^"]*)"/g)];
    check(ids.every((m) => m[1] === gen.CONNECTION_KEY && m[2] === gen.CONNECTION_KEY), `${rel} connectionId equals CONNECTION_KEY beside connectionResourceId`);
    check((text.match(/"connectionId"/g) || []).length === ids.length, `${rel} has no connectionId outside a connectionResourceId pair`);
    check((text.match(/"connectionResourceId"/g) || []).length === ids.length, `${rel} every connectionResourceId has a connectionId`);
  } else {
    check(!/connectionId/.test(text), `${rel} has no connectionId`);
  }
  check(!/(cloud|alpha|staging)\.uipath\.com\/(?!<|\{|draft\/)/i.test(text), `${rel} has no org URL`);
  check(!/@[a-z0-9-]+\.[a-z]{2,}/i.test(text.replace(/@odata\.[a-z]+/gi, "")), `${rel} has no email address`);
  const json = JSON.parse(text);
  for (const m of methodsIn(json, [], [])) {
    const envelope = m.trail.at(-2) === "with" && m.holder.endpoint === "/http-request" && m.holder.call === undefined;
    if (envelope) {
      check(m.value === "POST", `${rel} connector envelope method is POST to /http-request: ${m.value}`);
      check(m.holder.bodyParameters && m.holder.bodyParameters.method === "GET", `${rel} connector sends GET to Orchestrator`);
    } else {
      check(m.value === "GET", `${rel} ${m.trail.join(".")} is GET, not ${m.value}`);
    }
  }
}

// ---- per tool structure ----
const findTask = (node, key) => {
  if (Array.isArray(node)) { for (const x of node) { const f = findTask(x, key); if (f) return f; } return null; }
  if (node === null || typeof node !== "object") return null;
  if (Object.prototype.hasOwnProperty.call(node, key) && node[key] && typeof node[key] === "object") return node[key];
  for (const v of Object.values(node)) { const f = findTask(v, key); if (f) return f; }
  return null;
};
const endpointFragment = (t) => `"endpoint":${JSON.stringify(t.endpoint)}`;
const VALIDATE_CODES = [...new Set([...fs.readFileSync(path.join(root, "tools", "validate.js"), "utf8").matchAll(/fail\("([A-Z_]+)"/g)].map((m) => m[1]))];
const SHAPE_CODES = ["UPSTREAM_<status>", "UPSTREAM_ERROR", "UPSTREAM_UNEXPECTED", "ROW_TOO_LARGE", "INTERNAL_ERROR"];
check(VALIDATE_CODES.length >= 12, `validate.js codes found: ${VALIDATE_CODES.join(", ")}`);
const allResourceIds = new Set();
for (const t of spec.tools) {
  const n = t.name;
  const wf = readJson(path.join(n, "Workflow.json"));
  const ep = readJson(path.join(n, "entry-points.json"));
  const uiproj = readJson(path.join(n, "project.uiproj"));
  const bindings = readJson(path.join(n, "bindings_v2.json"));
  const res = readJson(resourceRel(n));

  // Steps and keys.
  const seq = wf.do[0].Sequence_1.do.map((s) => Object.keys(s)[0]);
  check(isDeepStrictEqual(seq, ["WorkflowStart", "Validate", "If_Ready#Wrapper", "Shape", "Response"]), `${n} root steps: ${seq.join(", ")}`);
  const validate = findTask(wf.do, "Validate");
  const shape = findTask(wf.do, "Shape");
  const get = findTask(wf.do, "Orchestrator_GET");
  const tryTask = findTask(wf.do, "Try");
  const record = findTask(wf.do, "Record_Error");
  const response = findTask(wf.do, "Response");
  check(validate && /"Validate": \$output/.test(validate.export.as), `${n} Validate exports as Validate`);
  check(shape && /"Shape": \$output/.test(shape.export.as), `${n} Shape exports as Shape`);
  check(get && /"Orchestrator_GET":/.test(get.export.as), `${n} HTTP step exports as Orchestrator_GET`);
  check(record && /"Record_Error": \$output/.test(record.export.as), `${n} catch step exports as Record_Error`);
  check(tryTask && Array.isArray(tryTask.try) && Object.keys(tryTask.try[0])[0] === "Orchestrator_GET", `${n} Try wraps Orchestrator_GET`);
  check(tryTask && tryTask.catch && Object.keys(tryTask.catch.do[0])[0] === "Record_Error", `${n} catch runs Record_Error`);
  check(response && response.response === "${$context.outputs.Shape}" && response.markJobAsFailed === false && response.then === "end",
    `${n} Response returns Shape, markJobAsFailed false: ${show(response)}`);

  // The embedded bodies.
  const vcode = validate.run.script.code;
  check(vcode.includes(endpointFragment(t)), `${n} Validate embeds its endpoint ${t.endpoint}`);
  for (const other of spec.tools) {
    if (other.name === n) continue;
    check(!vcode.includes(endpointFragment(other)) && !shape.run.script.code.includes(endpointFragment(other)),
      `${n} does not embed ${other.name}'s endpoint`);
  }
  check(vcode.includes(JSON.stringify(t)) && vcode.includes(JSON.stringify(spec._meta)), `${n} Validate embeds its spec entry and meta`);
  check(shape.run.script.code.includes(JSON.stringify(t)) && /const MAX_CHARS = 256000;/.test(shape.run.script.code), `${n} Shape embeds its spec and the output cap`);
  check(!/__[A-Z_]+__/.test(JSON.stringify(wf)), `${n} Workflow.json has no unfilled placeholder`);

  // Connector call.
  check(get.call === "UiPath.IntSvc" && get.with.connector === "uipath-uipath-orchestrator", `${n} uses the Orchestrator connector`);
  check(get.with.connectionResourceId === gen.CONNECTION_KEY, `${n} connectionResourceId is CONNECTION_KEY`);
  check(get.with.connectionId === gen.CONNECTION_KEY, `${n} connectionId is CONNECTION_KEY`);
  check(Object.keys(get.with).indexOf("connectionId") + 1 === Object.keys(get.with).indexOf("connectionResourceId"), `${n} connectionId sits directly above connectionResourceId`);
  check(get.with.bodyParameters.method === "GET", `${n} sends GET`);
  check(/Validate\?*\.endpoint/.test(get.with.bodyParameters.url) && /Validate\?*\.headers/.test(get.with.bodyParameters.headers) &&
    /Validate\?*\.query/.test(get.with.bodyParameters.query), `${n} url, headers, query come from Validate`);
  check(isDeepStrictEqual(Object.keys(get.with.bodyParameters).sort(), ["headers", "method", "query", "url"]), `${n} bodyParameters are method/url/headers/query only`);

  // Bindings.
  check(bindings.resources.length === 1, `${n} binds one resource`);
  const b = bindings.resources[0];
  check(b.resource === "Connection" && b.key === gen.CONNECTION_KEY && b.value.ConnectionId.defaultValue === gen.CONNECTION_KEY,
    `${n} binding key and default are CONNECTION_KEY: ${show(b)}`);
  check(b.activityId === "Orchestrator_GET" && b.metadata.Connector === "uipath-uipath-orchestrator", `${n} binding names the HTTP step`);

  // Project file.
  check(isDeepStrictEqual(uiproj, { Name: n, ProjectType: "Api", MainFile: "Workflow.json" }), `${n} project.uiproj: ${show(uiproj)}`);

  // Entry point and schemas.
  check(ep.entryPoints.length === 1 && ep.entryPoints[0].type === "Api" && ep.entryPoints[0].filePath === "content/Workflow.json", `${n} entry point`);
  check(UUID.test(ep.entryPoints[0].uniqueId), `${n} entry point uniqueId is a UUID`);
  const input = ep.entryPoints[0].input;
  const output = ep.entryPoints[0].output;
  check(isDeepStrictEqual(wf.input.schema.document, input), `${n} Workflow input schema equals entry point input`);
  check(isDeepStrictEqual(wf.output.schema.document, output), `${n} Workflow output schema equals entry point output`);
  const props = input.properties;
  const reqNames = (t.requiredInputs || []).map((r) => r.name);
  const want = ["Filter", "Select", "OrderBy", "Top", "Skip"];
  if (t.folder !== "tenant") want.unshift("FolderId");
  if (!reqNames.length) want.push("Id");
  for (const k of want.concat(reqNames)) check(props[k] && typeof props[k].description === "string" && props[k].description.length > 10, `${n} input ${k} is described`);
  check(isDeepStrictEqual(Object.keys(props).sort(), want.concat(reqNames).sort()), `${n} inputs are ${want.concat(reqNames).join(", ")}: ${Object.keys(props).join(", ")}`);
  if (props.FolderId) check(props.FolderId.type === "integer", `${n} FolderId is an integer`);
  if (props.Id) check(props.Id.type === (t.keyType === "int" ? "integer" : "string"), `${n} Id type matches key type ${t.keyType}`);
  for (const k of ["Filter", "Select", "OrderBy"]) check(props[k].type === "string", `${n} ${k} is a string`);
  for (const k of ["Top", "Skip"]) check(props[k].type === "integer", `${n} ${k} is an integer`);
  for (const r of reqNames) check(props[r].type === "string" || props[r].type === "integer", `${n} ${r} has a type`);
  const required = (t.folder === "required" ? ["FolderId"] : []).concat(reqNames);
  check(isDeepStrictEqual(input.required, required), `${n} required inputs ${required.join(", ")}: ${show(input.required)}`);
  for (const f of t.filterable) check(props.Filter.description.includes(f), `${n} Filter description lists ${f}`);
  check(isDeepStrictEqual(Object.keys(output.properties).sort(), ["Count", "Error", "Items", "NextSkip", "Ok", "Truncated"]), `${n} output is ToolOutput`);
  for (const [k, v] of Object.entries(output.properties)) check(typeof v.description === "string" && v.description.length > 10, `${n} output ${k} is described`);
  // Count, NextSkip and Error hold null in real outputs, so their schemas say so. Agent Builder refuses a
  // type list such as ["integer", "null"] in a tool resource, so they are one type plus nullable: true.
  for (const [k, t] of [["Count", "integer"], ["NextSkip", "integer"], ["Error", "object"]]) {
    check(output.properties[k].type === t && output.properties[k].nullable === true, `${n} ${k} is a nullable ${t}: ${show(output.properties[k])}`);
  }
  check(output.properties.Ok.type === "boolean" && output.properties.Items.type === "array" && output.properties.Truncated.type === "boolean", `${n} Ok, Items and Truncated keep their types`);
  for (const c of VALIDATE_CODES.concat(SHAPE_CODES)) check(output.properties.Error.description.includes(c), `${n} Error description lists ${c}`);

  // Tool resource.
  check(res.$resourceType === "tool" && res.type === "api" && res.location === "solution" && res.isEnabled === true, `${n} resource kind`);
  check(res.id === gen.toolResourceId(n) && UUID.test(res.referenceKey) && res.referenceKey !== res.id, `${n} resource ids`);
  allResourceIds.add(res.id); allResourceIds.add(res.referenceKey);
  check(res.name === n && res.description === t.description, `${n} resource name and description from spec`);
  check(isDeepStrictEqual(res.inputSchema, input) && isDeepStrictEqual(res.outputSchema, output), `${n} resource schemas equal entry point`);
  check(isDeepStrictEqual(res.properties, { processName: n, folderPath: "solution_folder", exampleCalls: [] }), `${n} resource properties`);
}
check(allResourceIds.size === 26, "resource ids and reference keys are all distinct");

// ---- harness runs ----
const jobsWf = readJson(path.join("Get_Jobs", "Workflow.json"));
const page = (rows, count) => ({ statusCode: 200, content: { "@odata.context": "x", "@odata.count": count, value: rows } });

{
  const seen = [];
  const r = runWorkflowDetailed(jobsWf, {}, (req) => { seen.push(req); return page([{ Id: 1, State: "Successful" }], 1); });
  check(seen.length === 1, `Get_Jobs {} calls HTTP once: ${seen.length}`);
  check(seen[0] && seen[0].url === "/odata/Jobs", `Get_Jobs {} url: ${seen[0] && seen[0].url}`);
  check(seen[0] && seen[0].method === "GET", "Get_Jobs {} method GET");
  check(seen[0] && seen[0].query.$top === "50" && seen[0].query.$count === "true", `Get_Jobs {} $top 50: ${show(seen[0] && seen[0].query)}`);
  check(seen[0] && isDeepStrictEqual(seen[0].headers, {}), "Get_Jobs {} sends no folder header");
  check(r.output.Ok === true && r.output.Count === 1 && r.output.Items.length === 1 && r.output.Error === null, `Get_Jobs {} output: ${show(r.output)}`);
  check(!("Record_Error" in r.context.outputs), "success path: Record_Error is absent");
  check(r.context.outputs.Orchestrator_GET && r.context.outputs.Orchestrator_GET.statusCode === 200, "success path: Orchestrator_GET recorded");
}
{
  let called = 0;
  const r = runWorkflowDetailed(jobsWf, { Filter: "Robot/Password ne null" }, () => { called++; return page([], 0); });
  check(called === 0, `hidden-field filter never reaches HTTP (called ${called})`);
  check(r.output.Ok === false && r.output.Error && r.output.Error.Code === "INVALID_FILTER_FIELD", `hidden-field filter output: ${show(r.output)}`);
  check(!("Orchestrator_GET" in r.context.outputs) && !("Record_Error" in r.context.outputs), "not-ready path: no HTTP output, no error record");
}
{
  let out;
  let threw = null;
  try {
    out = runWorkflow(jobsWf, { FolderId: 7 }, () => {
      throw httpError(403, "Forbidden", { message: "You are not authorized", errorCode: 0 });
    });
  } catch (e) { threw = e; }
  check(threw === null, `403 does not throw: ${threw && threw.stack}`);
  check(out && out.Ok === false && out.Error && out.Error.Code === "UPSTREAM_403", `403 output: ${show(out)}`);
  check(out && out.Error && /You are not authorized/.test(out.Error.Message), `403 keeps Orchestrator's message: ${show(out)}`);
  check(out && out.Error && /permission/.test(out.Error.Hint), "403 hint comes from shape");
}
{
  const out = runWorkflow(jobsWf, {}, () => { throw httpError(400, "Bad Request", { message: "The query specified in the URI is not valid.", errorCode: 1015 }); });
  check(out.Ok === false && out.Error.Code === "UPSTREAM_400" && /not valid/.test(out.Error.Message) && /1015/.test(out.Error.Message), `400 output: ${show(out)}`);
}
{
  // No HTTP status: the runtime reports such failures with status 500 (harness assumption).
  const out = runWorkflow(jobsWf, {}, () => { throw new Error("socket hang up"); });
  check(out.Ok === false && /^UPSTREAM_(ERROR|500)$/.test(out.Error.Code) && /socket hang up/.test(out.Error.Message), `network error output: ${show(out)}`);
}
{
  // A long non-HTTP failure: Record_Error keeps at most 300 characters of it.
  const r = runWorkflowDetailed(jobsWf, {}, () => { throw new Error("y".repeat(800)); });
  const rec = r.context.outputs.Record_Error;
  check(rec && typeof rec.message === "string" && rec.message.length <= 300 && rec.message.length > 100, `Record_Error message capped at 300: ${rec && rec.message.length}`);
  check(isDeepStrictEqual(Object.keys(rec).sort(), ["errorCode", "message", "statusCode"]), `Record_Error shape: ${show(rec)}`);
  check(r.output.Ok === false && r.output.Error.Message.length <= 300, `long failure output message <= 300: ${r.output.Error.Message.length}`);
}
{
  // A 403 as the catch sees it: status and Orchestrator's message are parsed from title/detail/data.cause.
  const r = runWorkflowDetailed(jobsWf, { FolderId: 7 }, () => { throw httpError(403, "Forbidden", { message: "You are not authorized", errorCode: 0 }); });
  check(isDeepStrictEqual(r.context.outputs.Record_Error, { statusCode: 403, message: "You are not authorized", errorCode: 0 }), `Record_Error from a 403: ${show(r.context.outputs.Record_Error)}`);
  const long = runWorkflowDetailed(jobsWf, {}, () => { throw httpError(400, "Bad Request", { message: "z".repeat(900), errorCode: 1015 }); });
  check(long.context.outputs.Record_Error.message.length === 300 && long.context.outputs.Record_Error.errorCode === 1015, "a long upstream message is cut to 300");
}
{
  // The harness records each connector call's envelope and body.
  const r = runWorkflowDetailed(jobsWf, { FolderId: 7, Top: 2 }, () => page([], 0));
  const c = r.calls[0];
  check(r.calls.length === 1 && c.task === "Orchestrator_GET" && c.connector === "uipath-uipath-orchestrator" && c.endpoint === "/http-request" && c.method === "POST",
    `call envelope recorded: ${show(c)}`);
  check(c && c.bodyParameters.method === "GET" && c.bodyParameters.url === "/odata/Jobs" && c.bodyParameters.headers["X-UIPATH-OrganizationUnitId"] === "7" &&
    c.bodyParameters.query.$top === "2", `call body recorded: ${show(c && c.bodyParameters)}`);
}
{
  // A JSON-less status text: message falls back to it, not to a stack.
  const out = runWorkflow(jobsWf, {}, () => { throw httpError(503, "Service Unavailable", "<html>busy</html>"); });
  check(out.Ok === false && out.Error.Code === "UPSTREAM_503", `503 output: ${show(out)}`);
}
{
  const seen = [];
  const out = runWorkflow(jobsWf, { Id: 5, FolderId: "7" }, (req) => { seen.push(req); return { statusCode: 200, content: { "@odata.context": "x", Id: 5, State: "Faulted" } }; });
  check(seen[0] && seen[0].url === "/odata/Jobs(5)" && seen[0].headers["X-UIPATH-OrganizationUnitId"] === "7", `key read request: ${show(seen[0])}`);
  check(out.Ok === true && out.Count === 1 && out.Items[0].State === "Faulted" && !("@odata.context" in out.Items[0]), `key read output: ${show(out)}`);
}
// Every tool, minimal valid input, empty page: one GET to its own endpoint, Ok true.
for (const t of spec.tools) {
  const wf = readJson(path.join(t.name, "Workflow.json"));
  const input = {};
  if (t.folder === "required") input.FolderId = 11;
  for (const r of t.requiredInputs || []) input[r.name] = r.type === "guid" ? "0b0c0d0e-0000-4000-8000-000000000001" : r.type === "int" ? 1 : "x";
  const seen = [];
  const out = runWorkflow(wf, input, (req) => { seen.push(req); return page([], 0); });
  check(seen.length === 1 && seen[0].url === t.endpoint && seen[0].method === "GET", `${t.name} minimal input GETs ${t.endpoint}: ${show(seen)}`);
  check(out.Ok === true && out.Count === 0 && out.NextSkip === null, `${t.name} minimal input output: ${show(out)}`);
  if (t.folder === "required") {
    let called = 0;
    const missing = runWorkflow(wf, {}, () => { called++; return page([], 0); });
    check(called === 0 && missing.Ok === false && ["MISSING_FOLDER", "MISSING_INPUT"].includes(missing.Error.Code), `${t.name} without FolderId: ${show(missing)}`);
  }
}

// ---- harness constructs (used by later workflows) ----
const wrap = (steps, extra) => Object.assign({
  document: { dsl: "1.0.0", name: "T", version: "0.0.1", namespace: "default", metadata: { variables: [] } },
  do: [{ Sequence_1: { do: [{ WorkflowStart: {
    set: "${Object.entries($workflow.definition?.document?.metadata?.variables?.schema?.document?.properties || {}).reduce((acc, [name, def]) => ({ ...acc, [name]: def?.default }), {}) }",
    output: { as: "${$input}" }, export: { as: "{ ...$context, variables: { ...$context.variables, ...$output } }" } } }].concat(steps) } }],
  evaluate: { mode: "strict", language: "javascript" },
}, extra || {});
const out = (key) => ({ as: `{ ...$context, outputs: { ...$context?.outputs, "${key}": $output } }` });
const vars = { as: "{ ...$context, variables: { ...$context.variables, ...$output } }" };
{
  const wf = wrap([
    { Assign_1: { set: { n: "${0}" }, export: vars } },
    { Do_While_1: {
      for: { in: "${ [1] }" }, doWhile: "${$context.variables.n < 3}",
      do: [{ "Do_While_1#Body": { do: [{ Assign_2: { set: { n: "${$context.variables.n + 1}" }, export: vars } }],
        export: { as: "{ ...$context, outputs: { ...$context?.outputs, \"Do_While_1\": { results: [ ...($context?.outputs?.Do_While_1?.results ?? []), $output ] } } }" } } }],
    } },
    { For_Each_1: {
      for: { each: "item", in: "${[10, 20, 30, 40]}", at: "idx" },
      do: [{ "For_Each_1#Body": { do: [
        { "If_1#Wrapper": { do: [
          { If_1: { switch: [{ case: { when: "${$item > 25}", then: "If_1#Then" } }, { default: { then: "If_1#Else" } }] } },
          { "If_1#Then": { do: [{ Break_1: { break: "true", then: "exit", set: "${$input}" } }], then: "exit" } },
          { "If_1#Else": { do: [{ Js_1: { run: { script: { code: "return $item * 2 + $idx;", language: "javascript", arguments: "${{ \"$item\": $item, \"$idx\": $idx }}" } }, export: out("Js_1") } }], then: "exit" } },
        ], export: out("If_1") } },
      ], export: { as: "{ ...$context, outputs: { ...$context?.outputs, \"For_Each_1\": { results: [ ...($idx == 0 ? [] : ($context?.outputs?.For_Each_1?.results ?? [])), $context.outputs.Js_1 ] } } }" } } }],
    } },
    { Try_1: { try: [{ Js_2: { run: { script: { code: "throw new Error('boom');", language: "javascript", arguments: "${{ \"$context\": $context }}" } }, export: out("Js_2") } }],
      catch: { as: "err", do: [{ Js_3: { run: { script: { code: "return { title: String($err.title), keys: Object.keys($err).sort(), task: $err.originatingTaskName };", language: "javascript", arguments: "${{ \"$err\": $err }}" } }, export: out("Js_3") } }] },
      export: out("Try_1") } },
    { Response_1: { response: "${{ n: $context.variables.n, loops: $context.outputs.Do_While_1.results.length, each: $context.outputs.For_Each_1.results, caught: $context.outputs.Js_3, text: `${$context.variables.n}` }}", markJobAsFailed: false, then: "end" } },
    { Never: { set: { n: "${999}" }, export: vars } },
  ]);
  const r = runWorkflow(wf, {}, () => { throw new Error("no http"); });
  check(r.n === 3 && r.loops === 3, `DoWhile runs until its condition fails: ${show(r)}`);
  check(isDeepStrictEqual(r.each, [20, 41]), `ForEach with If and Break: ${show(r.each)}`);
  check(/boom/.test(r.caught.title), `TryCatch binds the error: ${show(r.caught)}`);
  check(isDeepStrictEqual(r.caught.keys, ["detail", "originatingTaskName", "status", "title", "type"]) && r.caught.task === "Js_2",
    `catch binding is ProblemDetails-shaped, no message: ${show(r.caught)}`);
  check(r.text === "3", `template literal inside an expression: ${show(r.text)}`);
}
{
  const wf = wrap([
    { Assign_1: { set: { label: "id-${$workflow.input.x}-${$workflow.input.y}" }, export: vars } },
    { Response_1: { response: "${$context.variables.label}", markJobAsFailed: false, then: "end" } },
  ]);
  check(runWorkflow(wf, { x: 1, y: "b" }, null) === "id-1-b", "string interpolation of several ${} parts");
}
{
  let threw = null;
  try { runWorkflow(wrap([{ Odd_1: { emit: { event: {} } } }]), {}, null); } catch (e) { threw = e; }
  check(threw && /Odd_1/.test(threw.message), "an unsupported task fails loudly");
}
{
  // The runtime ignores run.script.arguments: a script sees the whole scope as globals,
  // loop and catch bindings included, whatever its arguments say.
  const script = (code, args) => wrap([
    { Js_1: { run: { script: { code, language: "javascript", arguments: args } }, export: out("Js_1") } },
    { Response_1: { response: "${$context.outputs.Js_1}", markJobAsFailed: false, then: "end" } },
  ]);
  check(runWorkflow(script("return $workflow.input.a + 1;", "${{}}"), { a: 1 }, null) === 2, "a script reads $workflow without declaring it");
  check(runWorkflow(script("return $workflow.input.a + 1;", undefined), { a: 1 }, null) === 2, "a script without arguments still runs");
  const tryWf = wrap([{ Try_1: {
    try: [{ Js_2: { run: { script: { code: "throw new Error('x');", language: "javascript", arguments: "${{}}" } }, export: out("Js_2") } }],
    catch: { as: "workflowError", do: [{ Js_3: { run: { script: { code: "return $workflowError.status;", language: "javascript", arguments: "${{}}" } }, export: out("Js_3") } }] },
    export: out("Try_1") } },
    { Response_1: { response: "${$context.outputs.Js_3}", markJobAsFailed: false, then: "end" } }]);
  check(runWorkflow(tryWf, {}, null) === 500, "a catch script reads its binding without declaring it");
  let threw = null;
  try { runWorkflow(script("return $nowhere;", "${{}}"), {}, null); } catch (e) { threw = e; }
  check(threw && /\$nowhere is not defined/.test(threw.message), `a name outside the scope fails: ${threw && threw.message}`);
}

// ---- solution file and descriptors ----
// The .uipx and resources/solution_folder/** are written by `uip solution`; these
// checks hold them to the public tree's rules. The packed zip (dist/) is not checked.
{
  const UIPX = "OrchestratorAssistant.uipx";
  const SF = path.join("resources", "solution_folder");
  const BATCHES = ["Job_Signal_Batch", "Trigger_Misfire_Batch", "Queue_Health_Batch", "Estate_Health_Batch"].concat(gen.HAND_WRITTEN_GET_TOOLS);
  const AGENTS = ["Orchestrator Assistant", "Service Health Report Agent"];
  const projects = names.concat(BATCHES, AGENTS);
  const walk = (rel) => fs.readdirSync(path.join(root, rel), { withFileTypes: true })
    .flatMap((e) => e.isDirectory() ? walk(path.join(rel, e.name)) : [path.join(rel, e.name)]);

  check(fs.existsSync(path.join(root, UIPX)), `${UIPX} exists`);
  check(fs.existsSync(path.join(root, SF)), `${SF} exists`);
  const ignore = fs.existsSync(path.join(root, ".gitignore")) ? fs.readFileSync(path.join(root, ".gitignore"), "utf8").split(/\r?\n/) : [];
  for (const p of ["dist/", ".DS_Store", ".agent-builder/"]) check(ignore.includes(p), `.gitignore lists ${p}`);

  if (fs.existsSync(path.join(root, UIPX)) && fs.existsSync(path.join(root, SF))) {
    const uipx = readJson(UIPX);
    check(UUID.test(uipx.SolutionId), `${UIPX} has a SolutionId: ${uipx.SolutionId}`);
    const listed = (uipx.Projects || []).map((p) => p.ProjectRelativePath);
    check(isDeepStrictEqual(listed.slice().sort(), projects.map((p) => `${p}/project.uiproj`).sort()),
      `${UIPX} lists exactly the 20 projects: ${listed.join(", ")}`);
    for (const p of uipx.Projects || []) {
      check(UUID.test(p.Id), `${p.ProjectRelativePath} has a project Id`);
      const want = AGENTS.some((a) => p.ProjectRelativePath.startsWith(`${a}/`)) ? "Agent" : "Api";
      check(p.Type === want, `${p.ProjectRelativePath} is type ${want}: ${p.Type}`);
    }

    const files = walk(SF).filter((f) => !/\.DS_Store$/.test(f));
    const lower = files.map((f) => f.split(path.sep).join("/").toLowerCase());
    const connections = files.filter((f, i) => lower[i].includes("/connection/"));
    check(connections.length === 1, `exactly one connection descriptor: ${connections.join(", ")}`);
    check(!lower.some((f) => /\/(asset|bucket)\//.test(f)), "no asset or bucket descriptor");
    check(!lower.some((f) => /uipath-uipath-(http|airdk)/.test(f)), "no http or airdk connection descriptor");
    const connRel = path.join(SF, "connection", "uipath-uipath-orchestrator", "UiPath_Orchestrator.json");
    if (fs.existsSync(path.join(root, connRel))) {
      const c = readJson(connRel).resource;
      check(c.key === gen.CONNECTION_KEY, `connection descriptor key is CONNECTION_KEY: ${c.key}`);
      check(c.kind === "connection" && c.type === "uipath-uipath-orchestrator", `connection descriptor kind/type: ${c.kind}/${c.type}`);
      check(c.spec && c.spec.authenticationType === "AuthenticateAfterDeployment", `connection authenticates after deployment: ${show(c.spec)}`);
      check(c.spec && c.spec.connectorKey === "uipath-uipath-orchestrator", "connection connector is uipath-uipath-orchestrator");
    } else {
      check(false, `${connRel} exists`);
    }

    // Process descriptors: one per project; API ones carry the connection, agents their tools.
    const processRel = (p) => files.find((f) => /[\\/]process[\\/]/i.test(f) && path.basename(f) === `${p.replace(/ /g, "_")}.json`);
    const descriptorKeys = new Map();
    for (const p of projects) {
      const rel = processRel(p);
      check(rel, `process descriptor for ${p} exists`);
      if (!rel) continue;
      const r = readJson(rel).resource;
      descriptorKeys.set(p, r.key);
      const rtd = r.runtimeDependencies || [];
      const conns = rtd.filter((d) => /^connection$/i.test(d.resourceKind || d.bindingType || ""));
      for (const d of conns) {
        check(d.bindingKey === gen.CONNECTION_KEY && (d.resourceKey === undefined || d.resourceKey === gen.CONNECTION_KEY) &&
          (!d.bindingValues || !d.bindingValues.connectionId || d.bindingValues.connectionId.defaultValue === gen.CONNECTION_KEY),
          `${p} Connection runtime dependency uses CONNECTION_KEY: ${show(d)}`);
      }
      if (!AGENTS.includes(p)) check(conns.length >= 1, `${p} has a Connection runtime dependency`);
    }
    const toolSets = { "Orchestrator Assistant": names.concat(BATCHES, ["Service Health Report Agent"]), "Service Health Report Agent": gen.REPORT_TOOLS };
    for (const a of AGENTS) {
      const rel = processRel(a);
      if (!rel) continue;
      const rtd = readJson(rel).resource.runtimeDependencies || [];
      const tools = rtd.filter((d) => /^process$/i.test(d.resourceKind || d.bindingType || "")).map((d) => d.bindingKey);
      check(rtd.length > 0, `${a} descriptor has runtimeDependencies`);
      check(isDeepStrictEqual(tools.slice().sort(), toolSets[a].slice().sort()), `${a} runtimeDependencies list its ${toolSets[a].length} tools: ${tools.join(", ")}`);
    }

    // No tenant-specific or internal content. Every GUID must be minted by this tree:
    // project sources, the .uipx, or a descriptor's own key.
    const minted = new Set();
    const GUIDS = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
    for (const p of projects) {
      for (const f of walk(p).filter((x) => !x.split(path.sep).includes(".agent-builder"))) {
        for (const m of fs.readFileSync(path.join(root, f), "utf8").matchAll(GUIDS)) minted.add(m[0].toLowerCase());
      }
    }
    for (const m of fs.readFileSync(path.join(root, UIPX), "utf8").matchAll(GUIDS)) minted.add(m[0].toLowerCase());
    for (const f of files) { const k = readJson(f).resource?.key; if (k) minted.add(String(k).toLowerCase()); }
    // `uip solution pack` gives a runtime dependency with no debug overwrite the folder
    // key of solution_folder: SHA-256 of that name, read as a .NET Guid. No tenant id.
    const sha = crypto.createHash("sha256").update("solution_folder", "utf8").digest();
    const h = (i) => sha[i].toString(16).padStart(2, "0");
    const SOLUTION_FOLDER_KEY = [h(3) + h(2) + h(1) + h(0), h(5) + h(4), h(7) + h(6), h(8) + h(9), [10, 11, 12, 13, 14, 15].map(h).join("")].join("-");
    minted.add(SOLUTION_FOLDER_KEY);
    for (const f of files) {
      for (const d of readJson(f).resource?.runtimeDependencies || []) {
        if (d.folderKey !== undefined) check(d.folderKey === SOLUTION_FOLDER_KEY, `${f} runtime dependency folderKey is solution_folder's: ${d.folderKey}`);
      }
    }
    for (const f of [UIPX].concat(files)) {
      const text = fs.readFileSync(path.join(root, f), "utf8");
      check(!/(cloud|alpha|staging)\.uipath\.com\/(?!<|\{|draft\/)/i.test(text), `${f} has no org URL`);
      check(!/@[a-z0-9-]+\.[a-z]{2,}/i.test(text.replace(/@odata\.[a-z]+/gi, "")), `${f} has no email address`);
      const foreign = [...text.matchAll(GUIDS)].map((m) => m[0].toLowerCase()).filter((g) => !minted.has(g));
      check(foreign.length === 0, `${f} has only GUIDs minted by this tree: ${[...new Set(foreign)].join(", ")}`);
    }

    // Intra-solution tools point at the target's solution resource key.
    for (const a of AGENTS) {
      for (const t of toolSets[a]) {
        const resRel = path.join(a, "resources", t, "resource.json");
        if (!fs.existsSync(path.join(root, resRel))) { check(false, `${resRel} exists`); continue; }
        const r = readJson(resRel);
        check(r.location === "solution" && r.referenceKey === descriptorKeys.get(t),
          `${resRel} referenceKey is ${t}'s solution resource key: ${r.referenceKey} vs ${descriptorKeys.get(t)}`);
      }
    }
  }
}

if (failures) {
  console.error(`test-generate: ${failures} of ${checks} checks failed`);
  process.exit(1);
}
console.log(`test-generate: ${checks} checks passed`);
