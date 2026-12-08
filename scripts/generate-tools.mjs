#!/usr/bin/env node
// Generate the read-only Orchestrator Get tools from spec/orchestrator-objects.json.
//
//   node scripts/generate-tools.mjs           # write every generated file
//   node scripts/generate-tools.mjs --check   # exit 1 if any generated file is stale or missing
//
// For each spec tool it writes one API workflow project, <Tool>/{Workflow.json,
// entry-points.json, project.uiproj, bindings_v2.json}, built from
// tools/workflow.template.json with tools/validate.js and tools/shape.js embedded,
// and the agent's tool resource, Orchestrator Assistant/resources/<Tool>/resource.json.
// It also copies the agent's system prompt, Orchestrator Assistant/prompt/system.md,
// into agent.json messages[0]; the rest of agent.json is maintained by hand.
//
// For the Service Health Report Agent it copies prompt/system.md into agent.json
// messages[0] and prompt/user.md into messages[1] (with {{input.x}} as variable
// tokens), and writes the report agent's eight tool resources: the same resources the
// Orchestrator Assistant has, with ids of their own. It also writes the Assistant's
// tool resource for the report agent, with the report agent's input and output schemas.
//
// Every generated file is listed by generatedFiles(); --check compares each one byte
// for byte. To generate another file, add an entry there.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expand } from "../tools/defang-embed.mjs";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// The solution's one Orchestrator connection, bound by this resource key in every
// tool. Minted once for this tree; deployment links it to a real connection.
export const CONNECTION_KEY = "65e4e33f-1e0a-45a3-9b01-0249d625620d";
// The solution's Docs AI MCP server (resources/solution_folder/mcpServer/platform/uipath-docs.json): its
// resource key, a made-up value like CONNECTION_KEY. Deploying the solution creates the server.
export const DOCS_MCP_KEY = "7d3eea46-65e3-4a9b-b9ba-5546ae50e847";

// Output size cap for one tool call, in characters (see tools/shape.js).
export const MAX_OUTPUT_CHARS = 256000;

const AGENT_DIR = "Orchestrator Assistant";
export const REPORT_DIR = "Service Health Report Agent";
// The report agent's tools: four Get tools and the four summary tools.
export const REPORT_TOOLS = ["Get_Folders", "Get_Jobs", "Get_Triggers", "Get_Queues",
  "Job_Signal_Batch", "Trigger_Misfire_Batch", "Queue_Health_Batch", "Estate_Health_Batch"];
const REPORT_DESCRIPTION = "Writes a complete service health report for the whole tenant or named folders over a time window " +
  "(default: every folder the robot account can see, the last 24 hours): job totals and success rate, ranked fault signatures " +
  "with owners and categories, false-green parents, trigger and queue risks, and explicit coverage. All inputs are optional. " +
  "It runs its own multi-round sweep and takes a few minutes, so use it only when someone asks for a full health report. Read-only.";
const FOLDER_HEADER = "X-UIPATH-OrganizationUnitId";
// Get_* projects written by hand, not from the spec, like the four summary tools: their
// Workflow.json is rendered from <Tool>/steps/*.js by scripts/render-workflow-steps.mjs.
export const HAND_WRITTEN_GET_TOOLS = ["Get_Access_Links"];

// A deterministic, name-based UUID in the style of RFC 4122 version 5 (SHA-1 of
// namespace text + name), so regenerating never changes an id.
export function nameUuid(namespace, name) {
  const bytes = crypto.createHash("sha1").update(namespace + name, "utf8").digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function toolResourceId(name) {
  return nameUuid("public-orchestrator-assistant/tool/", name);
}
// A tool's referenceKey is its target's solution resource key: the `key` of the target's
// process descriptor, resources/solution_folder/process/<type>/<name>.json, which
// `uip solution projects add` mints. Before the solution exists, a name-based id.
let solutionKeys;
export function toolReferenceKey(name) {
  const base = path.join(ROOT, "resources", "solution_folder", "process");
  if (!fs.existsSync(base)) return nameUuid("public-orchestrator-assistant/ref/", name);
  if (!solutionKeys) {
    solutionKeys = new Map();
    for (const type of fs.readdirSync(base)) {
      const dir = path.join(base, type);
      if (!fs.statSync(dir).isDirectory()) continue;
      for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json"))) {
        const r = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")).resource;
        solutionKeys.set(r.name, r.key);
      }
    }
  }
  if (!solutionKeys.has(name)) throw new Error(`no process descriptor for ${name} under resources/solution_folder/process`);
  return solutionKeys.get(name);
}
// The report agent's own tool resources need ids distinct from the Assistant's.
export function reportToolResourceId(name) {
  return nameUuid("public-orchestrator-assistant/report-tool/", name);
}
export function entryPointId(name) {
  return nameUuid("public-orchestrator-assistant/entry-point/", name);
}

const read = (rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

export function loadSpec() {
  return JSON.parse(read("spec/orchestrator-objects.json"));
}

// A tool step body with its leading comment block dropped and placeholders filled.
function body(rel, replacements) {
  const lines = read(rel).split("\n");
  let start = 0;
  while (start < lines.length && (lines[start].startsWith("//") || lines[start].trim() === "")) start++;
  let code = lines.slice(start).join("\n").replace(/\n+$/, "");
  code = expand(code);
  for (const [key, value] of Object.entries(replacements)) {
    if (!code.includes(key)) throw new Error(`${rel} has no placeholder ${key}`);
    code = code.split(key).join(value);
  }
  const left = code.match(/__[A-Z_]+__/);
  if (left) throw new Error(`${rel} still has placeholder ${left[0]}`);
  return code;
}

// Error codes the agent can see in Error.Code: validate.js codes, then shape.js codes.
function errorCodes() {
  const validate = [...new Set([...read("tools/validate.js").matchAll(/fail\("([A-Z_]+)"/g)].map((m) => m[1]))];
  return validate.concat(["UPSTREAM_<status>", "UPSTREAM_ERROR", "UPSTREAM_UNEXPECTED", "ROW_TOO_LARGE", "INTERNAL_ERROR"]);
}

export function inputSchema(tool, meta) {
  const props = {};
  const required = [];
  const topDefault = Math.min(meta.topDefault, tool.topMax);
  const requiredInputs = tool.requiredInputs || [];
  if (tool.folder !== "tenant") {
    props.FolderId = {
      type: "integer",
      title: "Folder Id",
      description: (tool.folder === "required" ? "Required. " : "Optional; without it the list covers every folder the connection can see. ") +
        "The numeric Id of the folder to read, from Get_Folders. Sent as the " + FOLDER_HEADER + " header.",
    };
    if (tool.folder === "required") required.push("FolderId");
  }
  if (!requiredInputs.length) {
    props.Id = {
      type: tool.keyType === "int" ? "integer" : "string",
      title: "Id",
      description: "Reads one record by its key instead of a list (" +
        (tool.keyType === "int" ? "a positive whole number" : tool.keyType === "guid" ? "a GUID" : "the record's text Id") +
        "). Cannot be combined with Filter, OrderBy, Top or Skip.",
    };
  }
  props.Filter = {
    type: "string",
    title: "Filter",
    description: "OData $filter expression. Filterable fields: " +
      tool.filterable.join(", ") + ". Strings in single quotes; GUIDs and UTC timestamps bare; no navigation paths.",
  };
  props.Select = {
    type: "string",
    title: "Select",
    description: "Comma-separated fields to return. Default: " + tool.defaultSelect.join(", ") + ". All fields: " + tool.fields.join(", ") + ".",
  };
  props.OrderBy = {
    type: "string",
    title: "Order by",
    description: "OData $orderby, for example \"" + tool.sortable[0] + " desc\". Sortable fields: " + tool.sortable.join(", ") + ".",
  };
  props.Top = {
    type: "integer",
    title: "Top",
    description: "Page size, 1 to " + tool.topMax + ". Default " + topDefault + ".",
  };
  props.Skip = {
    type: "integer",
    title: "Skip",
    description: "Rows to skip; pass NextSkip from the previous result to read the next page. Default 0.",
  };
  for (const r of requiredInputs) {
    props[r.name] = {
      type: r.type === "int" ? "integer" : "string",
      title: r.name,
      description: "Required. " + (r.type === "guid" ? "A GUID. " : "") + "The tool lists records where " +
        r.filter.split("{value}").join("<" + r.name + ">") + ".",
    };
    required.push(r.name);
  }
  return { type: "object", title: "Inputs", properties: props, required };
}

export function outputSchema() {
  return {
    type: "object",
    title: "Outputs",
    properties: {
      Ok: { type: "boolean", description: "True when the read succeeded; false when Error says why it did not." },
      Items: {
        type: "array",
        items: { type: "object", additionalProperties: true },
        description: "The rows read (one row for an Id read), with the selected fields only. Keys whose names look like secrets are removed at any depth.",
      },
      Count: { type: "integer", nullable: true, description: "Total rows matching the request across all pages, as Orchestrator counts them; null when unknown." },
      NextSkip: { type: "integer", nullable: true, description: "The Skip value for the next page; null when there are no more rows." },
      Truncated: { type: "boolean", description: "True when rows were left out to keep the output under the size limit; continue with NextSkip." },
      Error: {
        type: "object",
        nullable: true,
        description: "Null on success. Otherwise Code, Message and Hint. Codes: " + errorCodes().join(", ") +
          ". UPSTREAM_<status> carries Orchestrator's HTTP status, for example UPSTREAM_403, with Orchestrator's own message.",
        properties: {
          Code: { type: "string", description: "The error code." },
          Message: { type: "string", description: "What went wrong." },
          Hint: { type: "string", description: "What to do next." },
        },
      },
    },
  };
}

// Fills exact-match string placeholders in a parsed template; every one must be used.
function fill(node, values, used) {
  if (typeof node === "string") {
    if (Object.prototype.hasOwnProperty.call(values, node)) { used.add(node); return values[node]; }
    return node;
  }
  if (Array.isArray(node)) return node.map((v) => fill(v, values, used));
  if (node && typeof node === "object") {
    const out = {};
    for (const [k, v] of Object.entries(node)) out[k] = fill(v, values, used);
    return out;
  }
  return node;
}

export function workflow(tool, meta, template) {
  const values = {
    __INPUT_SCHEMA__: inputSchema(tool, meta),
    __OUTPUT_SCHEMA__: outputSchema(),
    __VALIDATE__: body("tools/validate.js", { __SPEC__: JSON.stringify(tool), __META__: JSON.stringify(meta) }),
    __SHAPE__: body("tools/shape.js", { __SPEC__: JSON.stringify(tool), __MAX_OUTPUT_CHARS__: String(MAX_OUTPUT_CHARS) }),
    __CONNECTION_KEY__: CONNECTION_KEY,
  };
  const used = new Set();
  const out = fill(template, values, used);
  for (const k of Object.keys(values)) if (!used.has(k)) throw new Error(`template does not use ${k}`);
  const left = JSON.stringify(out).match(/__[A-Z_]+__/);
  if (left) throw new Error(`template has an unknown placeholder ${left[0]}`);
  return out;
}

export function entryPoints(tool, meta) {
  return {
    $schema: "https://cloud.uipath.com/draft/2024-12/entry-point",
    $id: "entry-points.json",
    entryPoints: [{
      filePath: "content/Workflow.json",
      uniqueId: entryPointId(tool.name),
      type: "Api",
      input: inputSchema(tool, meta),
      output: outputSchema(),
    }],
  };
}

export function bindings() {
  return {
    version: "2.0",
    resources: [{
      resource: "Connection",
      key: CONNECTION_KEY,
      activityId: "Orchestrator_GET",
      activityDisplayName: "UiPath Orchestrator HTTP Request",
      value: { ConnectionId: { defaultValue: CONNECTION_KEY, isExpression: false } },
      metadata: {
        UseConnectionService: "true",
        Connector: "uipath-uipath-orchestrator",
        ActivityName: "UiPath Orchestrator HTTP Request",
        BindingsVersion: "2.2",
        SolutionsSupport: "true",
      },
    }],
  };
}

export function toolResource(tool, meta) {
  return {
    $resourceType: "tool",
    id: toolResourceId(tool.name),
    referenceKey: toolReferenceKey(tool.name),
    name: tool.name,
    type: "api",
    description: tool.description,
    location: "solution",
    isEnabled: true,
    inputSchema: inputSchema(tool, meta),
    outputSchema: outputSchema(),
    settings: {},
    guardrail: { policies: [] },
    argumentProperties: {},
    properties: { processName: tool.name, folderPath: "solution_folder", exampleCalls: [] },
  };
}

// A prompt as agent.json carries it: prompt/<file> without trailing newlines.
function promptText(agentDir, file) {
  return read(path.join(agentDir, "prompt", file)).replace(/\n+$/, "");
}
export function systemPrompt() {
  return promptText(AGENT_DIR, "system.md");
}

// contentTokens for a user prompt: {{input.x}} becomes a variable token, the text
// around it simpleText tokens.
export function userTokens(template) {
  const tokens = [];
  const pattern = /\{\{input\.([A-Za-z0-9_]+)\}\}/g;
  let last = 0;
  let m;
  while ((m = pattern.exec(template)) !== null) {
    if (m.index > last) tokens.push({ type: "simpleText", rawString: template.slice(last, m.index) });
    tokens.push({ type: "variable", rawString: `input.${m[1]}` });
    last = m.index + m[0].length;
  }
  if (last < template.length) tokens.push({ type: "simpleText", rawString: template.slice(last) });
  return tokens;
}

// The report agent's agent.json text with messages[0] set to the system prompt and
// messages[1] to the user prompt. Everything else is kept as parsed.
export function syncedReportAgentJson(current, system, user) {
  const agent = JSON.parse(current);
  const [m0, m1] = Array.isArray(agent.messages) ? agent.messages : [];
  if (!m0 || m0.role !== "system" || !m1 || m1.role !== "user") {
    throw new Error(`${REPORT_DIR}/agent.json needs a system message and a user message`);
  }
  agent.messages[0] = { ...m0, content: system, contentTokens: [{ type: "simpleText", rawString: system }] };
  agent.messages[1] = { ...m1, content: user, contentTokens: userTokens(user) };
  return JSON.stringify(agent, null, 2) + (current.endsWith("\n") ? "\n" : "");
}

// The Assistant's tool resource for the report agent, from the report agent's schemas.
export function reportAgentToolResource(reportAgent) {
  return {
    $resourceType: "tool",
    id: toolResourceId(REPORT_DIR),
    referenceKey: toolReferenceKey(REPORT_DIR),
    name: REPORT_DIR,
    type: "agent",
    description: REPORT_DESCRIPTION,
    location: "solution",
    isEnabled: true,
    inputSchema: reportAgent.inputSchema,
    outputSchema: reportAgent.outputSchema,
    settings: {},
    guardrail: { policies: [] },
    argumentProperties: {},
    properties: { processName: REPORT_DIR, folderPath: "solution_folder" },
  };
}

// agent.json text with messages[0] (content and its one simpleText token) set to the
// prompt. Everything else is kept as parsed, in the same key order and layout.
export function syncedAgentJson(current, prompt) {
  const agent = JSON.parse(current);
  if (!Array.isArray(agent.messages) || !agent.messages[0] || agent.messages[0].role !== "system") {
    throw new Error(`${AGENT_DIR}/agent.json has no system message at messages[0]`);
  }
  agent.messages[0] = { ...agent.messages[0], content: prompt, contentTokens: [{ type: "simpleText", rawString: prompt }] };
  return JSON.stringify(agent, null, 2) + (current.endsWith("\n") ? "\n" : "");
}

// Every generated file: { rel, content }. Add new generated outputs here.
export function generatedFiles() {
  const spec = loadSpec();
  const template = JSON.parse(read("tools/workflow.template.json"));
  const files = [];
  for (const tool of spec.tools) {
    files.push({ rel: path.join(tool.name, "Workflow.json"), content: json(workflow(tool, spec._meta, template)) });
    files.push({ rel: path.join(tool.name, "entry-points.json"), content: json(entryPoints(tool, spec._meta)) });
    files.push({ rel: path.join(tool.name, "project.uiproj"), content: json({ Name: tool.name, ProjectType: "Api", MainFile: "Workflow.json" }) });
    files.push({ rel: path.join(tool.name, "bindings_v2.json"), content: json(bindings()) });
    files.push({ rel: path.join(AGENT_DIR, "resources", tool.name, "resource.json"), content: json(toolResource(tool, spec._meta)) });
  }
  const agentRel = path.join(AGENT_DIR, "agent.json");
  files.push({ rel: agentRel, content: syncedAgentJson(read(agentRel), systemPrompt()) });

  // The report agent: its prompts, its tools (the Assistant's resources with their own
  // ids; the summary tools' resources are maintained by hand in the Assistant), and the
  // Assistant's tool resource for it.
  const reportRel = path.join(REPORT_DIR, "agent.json");
  const reportText = read(reportRel);
  files.push({ rel: reportRel, content: syncedReportAgentJson(reportText, promptText(REPORT_DIR, "system.md"), promptText(REPORT_DIR, "user.md")) });
  const byName = Object.fromEntries(spec.tools.map((t) => [t.name, t]));
  for (const name of REPORT_TOOLS) {
    const source = byName[name]
      ? toolResource(byName[name], spec._meta)
      : JSON.parse(read(path.join(AGENT_DIR, "resources", name, "resource.json")));
    files.push({ rel: path.join(REPORT_DIR, "resources", name, "resource.json"), content: json({ ...source, id: reportToolResourceId(name) }) });
  }
  files.push({ rel: path.join(AGENT_DIR, "resources", REPORT_DIR, "resource.json"), content: json(reportAgentToolResource(JSON.parse(reportText))) });
  return files;
}

// Get_* project folders on disk that the spec no longer lists (hand-written ones aside).
function strayProjects() {
  const names = new Set(loadSpec().tools.map((t) => t.name).concat(HAND_WRITTEN_GET_TOOLS));
  return fs.readdirSync(ROOT).filter((d) => /^Get_/.test(d) && fs.statSync(path.join(ROOT, d)).isDirectory() && !names.has(d));
}

export function main(argv) {
  const check = argv.includes("--check");
  const files = generatedFiles();
  if (check) {
    const stale = [];
    for (const f of files) {
      const abs = path.join(ROOT, f.rel);
      if (!fs.existsSync(abs)) stale.push(`${f.rel} (missing)`);
      else if (fs.readFileSync(abs, "utf8") !== f.content) stale.push(`${f.rel} (stale)`);
    }
    for (const d of strayProjects()) stale.push(`${d} (not in the spec)`);
    if (stale.length) {
      console.error(`Generated files are out of date; run node scripts/generate-tools.mjs:\n  ${stale.join("\n  ")}`);
      return 1;
    }
    console.log(`${files.length} generated files are up to date.`);
    return 0;
  }
  let written = 0;
  for (const f of files) {
    const abs = path.join(ROOT, f.rel);
    if (fs.existsSync(abs) && fs.readFileSync(abs, "utf8") === f.content) continue;
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, f.content);
    written++;
  }
  for (const d of strayProjects()) console.warn(`warning: ${d} is not in the spec; delete it by hand`);
  console.log(`wrote ${written} of ${files.length} generated files.`);
  return 0;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) process.exit(main(process.argv.slice(2)));
