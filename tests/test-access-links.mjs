// Checks Get_Access_Links, the hand-written tool that names the robot account and builds
// links to the Orchestrator pages where an administrator grants it access: its files carry
// no connection id, email address or org URL, Workflow.json matches steps/*.js, its two
// requests are GETs through the Orchestrator connector, its schemas agree, and it behaves
// correctly when run offline through tests/lib/workflow-harness.mjs against a fake
// Orchestrator. The org name below is a placeholder; the ids are test values.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { isDeepStrictEqual } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const { runWorkflowDetailed, httpError } = await import(pathToFileURL(path.join(root, "tests", "lib", "workflow-harness.mjs")).href);
const gen = await import(pathToFileURL(path.join(root, "scripts", "generate-tools.mjs")).href);

let failures = 0;
let checks = 0;
const check = (ok, msg) => { checks++; if (!ok) { failures++; console.error(`FAIL: ${msg}`); } };
const show = (r) => String(JSON.stringify(r)).slice(0, 600);

const NAME = "Get_Access_Links";
const PROJECT_FILES = ["Workflow.json", "entry-points.json", "project.uiproj", "bindings_v2.json"];
const resourceRel = path.join("Orchestrator Assistant", "resources", NAME, "resource.json");
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
const canonical = (v) => Array.isArray(v) ? v.map(canonical)
  : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])])) : v;
const sameJson = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

// ---- files ----
check(gen.HAND_WRITTEN_GET_TOOLS.includes(NAME), `the generator lists ${NAME} as hand-written`);
for (const f of PROJECT_FILES) check(fs.existsSync(path.join(root, NAME, f)), `${NAME}/${f} exists`);
check(fs.existsSync(path.join(root, resourceRel)), `${resourceRel} exists`);
const render = spawnSync(process.execPath, [path.join(root, "scripts", "render-workflow-steps.mjs"), NAME, "--check"], { encoding: "utf8" });
check(render.status === 0, `render-workflow-steps ${NAME} --check exits 0 (got ${render.status}): ${render.stderr}`);
const steps = fs.readdirSync(path.join(root, NAME, "steps")).filter((f) => f.endsWith(".js"));
const fileList = PROJECT_FILES.map((f) => path.join(NAME, f)).concat(resourceRel, steps.map((f) => path.join(NAME, "steps", f)));
for (const rel of fileList) {
  const text = fs.readFileSync(path.join(root, rel), "utf8");
  if (rel.endsWith("Workflow.json")) {
    const pairs = [...text.matchAll(/"connectionId": "([^"]*)",\s*"connectionResourceId": "([^"]*)"/g)];
    check(pairs.length === 2 && pairs.every((m) => m[1] === gen.CONNECTION_KEY && m[2] === gen.CONNECTION_KEY), `${rel} has two connector calls bound to CONNECTION_KEY`);
  } else {
    check(!/connectionId"/.test(text), `${rel} has no connectionId`);
  }
  check(!/@[a-z0-9-]+\.[a-z]{2,}/i.test(text.replace(/@odata\.[a-z]+/gi, "")), `${rel} has no email address`);
  check(!/(cloud|alpha|staging)\.uipath\.com\/(?!<|\{|draft\/)/i.test(text), `${rel} has no org URL`);
  check(!/"(projectId|solutionId)"/.test(text), `${rel} carries no project or solution id`);
}
const build = fs.readFileSync(path.join(root, NAME, "steps", "Build_Access_Links.js"), "utf8");
check(build.startsWith("/* @defang */\n"), "Build_Access_Links embeds the shared defang");
const wf = readJson(path.join(NAME, "Workflow.json"));
const { defangSource } = await import(pathToFileURL(path.join(root, "tools", "defang-embed.mjs")).href);
check(JSON.stringify(wf).includes(JSON.stringify(defangSource()).slice(1, -1)), "Workflow.json carries tools/defang.js byte for byte");
const connectors = [];
(function walk(n) {
  if (Array.isArray(n)) return n.forEach(walk);
  if (!n || typeof n !== "object") return;
  for (const v of Object.values(n)) {
    if (v && typeof v === "object" && v.call === "UiPath.IntSvc") connectors.push(v.with);
    walk(v);
  }
})(wf.do);
check(connectors.length === 2 && connectors.every((w) => w.connector === "uipath-uipath-orchestrator" && w.method === "POST" &&
  w.endpoint === "/http-request" && w.bodyParameters.method === "GET"), `two connector calls, each a GET in the POST /http-request envelope: ${show(connectors.map((w) => w.bodyParameters))}`);
const bindings = readJson(path.join(NAME, "bindings_v2.json"));
check(bindings.resources.length === 1 && bindings.resources[0].key === gen.CONNECTION_KEY &&
  bindings.resources[0].value.ConnectionId.defaultValue === gen.CONNECTION_KEY, `${NAME} binds one connection, CONNECTION_KEY`);
check(isDeepStrictEqual(readJson(path.join(NAME, "project.uiproj")), { ProjectType: "Api", Name: NAME, Description: null, MainFile: "Workflow.json" }), "project.uiproj names the API project");
const res = readJson(resourceRel);
check(res.id === gen.toolResourceId(NAME) && res.referenceKey === gen.toolReferenceKey(NAME), "resource ids are generated");
check(res.name === NAME && res.type === "api" && res.location === "solution" && res.properties?.processName === NAME && res.properties?.folderPath === "solution_folder",
  "resource is a solution API tool that runs Get_Access_Links");
check(/UPSTREAM_403/.test(res.description) && /Get_Folders returns no folders/.test(res.description) && /Read-only/.test(res.description), "resource description says when to use it");
const ep = readJson(path.join(NAME, "entry-points.json"));
check(ep.entryPoints.length === 1 && ep.entryPoints[0].uniqueId === gen.entryPointId(NAME) && ep.entryPoints[0].type === "Api", "entry point id is generated");
check(sameJson(ep.entryPoints[0].input, res.inputSchema) && sameJson(wf.input.schema.document, res.inputSchema), "input schema agrees across workflow, entry point and resource");
check(sameJson(ep.entryPoints[0].output, res.outputSchema) && sameJson(wf.output.schema.document, res.outputSchema), "output schema agrees across workflow, entry point and resource");
check(isDeepStrictEqual(Object.keys(res.inputSchema.properties), ["FolderId"]) && res.inputSchema.properties.FolderId.type === "integer" &&
  res.inputSchema.required.length === 0, "the one input is an optional integer FolderId");
check(isDeepStrictEqual(Object.keys(res.outputSchema.properties), ["Ok", "RobotAccount", "OrchestratorUrl", "Links", "Permissions", "Error"]), "outputs: Ok, RobotAccount, OrchestratorUrl, Links, Permissions, Error");
check(isDeepStrictEqual(Object.keys(res.outputSchema.properties.Links.properties), ["Folders", "Roles", "TenantAccess", "FolderAccess", "AddToFolder"]), "Links names the five pages");
check(/NO_ORCHESTRATOR_URL/.test(res.outputSchema.properties.Error.description), "Error lists NO_ORCHESTRATOR_URL");
const descriptor = readJson(path.join("resources", "solution_folder", "process", "api", `${NAME}.json`)).resource;
check(descriptor.spec.entryPoints === fs.readFileSync(path.join(root, NAME, "entry-points.json"), "utf8") &&
  descriptor.spec.entryPointUniqueId === gen.entryPointId(NAME), "the process descriptor carries the entry points as written");

// ---- fake Orchestrator ----
const ORG = "exampleorg";
const BASE = `https://staging.uipath.com/${ORG}/Production/orchestrator_/`;
const USER_ID = 4242001;
const TENANT_ID = 100001;
const FOLDER_ID = 7007007;
// A synthetic address, built from pieces as tests/test-leak-gate.mjs builds its own.
const EMAIL = ["robot", "-mailbox"].join("") + "@" + "example" + ".com";
const USER_URL = "/odata/Users/UiPath.Server.Configuration.OData.GetCurrentUser";
const SETTINGS_URL = "/odata/Settings/UiPath.Server.Configuration.OData.GetWebSettings";
const currentUser = () => ({
  Id: USER_ID, UserName: "orchestrator-assistant-robot", TenantId: TENANT_ID, TenancyName: "Production",
  EmailAddress: EMAIL, Name: "Planted name", Surname: "Planted surname",
  RolesList: ["Planted role"], Key: "planted-key", Type: "Robot",
});
const keysValues = (url) => ({ Keys: ["Auth.Mode", "MonitoringUrl", "Other"], Values: ["x", url, "y"] });
const valueRows = (url) => ({ value: [{ Name: "Auth.Mode", Value: "x" }, { Name: "MonitoringUrl", Value: url }] });
function fake({ user = currentUser(), settings = keysValues(BASE), userError, settingsError } = {}) {
  return (req) => {
    if (req.url === USER_URL) { if (userError) throw userError; return { statusCode: 200, content: user }; }
    if (req.url === SETTINGS_URL) { if (settingsError) throw settingsError; return { statusCode: 200, content: settings }; }
    throw httpError(404, "Not Found", { message: `no route ${req.url}` });
  };
}
function run(input, http) {
  try {
    return runWorkflowDetailed(wf, input, http);
  } catch (e) {
    check(false, `${NAME} ran without throwing: ${e && e.stack}`);
    return { output: {}, calls: [] };
  }
}
const FOLDERS = `${BASE}folders?tid=${TENANT_ID}`;
const ROLES = `${BASE}manage-access/roles?tid=${TENANT_ID}`;
const TENANT_ACCESS = `${BASE}manage-access/assign-roles/${USER_ID}/edit-robot-account?tid=${TENANT_ID}`;
const FOLDER_ACCESS = `${BASE}folder/users?tid=${TENANT_ID}&fid=${FOLDER_ID}`;
const ADD_TO_FOLDER = `${BASE}folder/users/assign?tid=${TENANT_ID}&fid=${FOLDER_ID}`;

// ---- success, with and without FolderId ----
{
  let r = run({ FolderId: FOLDER_ID }, fake());
  let o = r.output;
  check(o.Ok === true && o.Error === null, `with FolderId: Ok: ${show(o)}`);
  check(isDeepStrictEqual(o.RobotAccount, { Id: USER_ID, UserName: "orchestrator-assistant-robot" }), `with FolderId: RobotAccount is Id and UserName only: ${show(o.RobotAccount)}`);
  check(o.OrchestratorUrl === BASE, `with FolderId: OrchestratorUrl: ${o.OrchestratorUrl}`);
  check(isDeepStrictEqual(o.Links, { Folders: FOLDERS, Roles: ROLES, TenantAccess: TENANT_ACCESS, FolderAccess: FOLDER_ACCESS, AddToFolder: ADD_TO_FOLDER }),
    `with FolderId: the five exact links: ${show(o.Links)}`);
  check(Object.values(o.Links).every((u) => u.startsWith(o.OrchestratorUrl)), "every link starts with OrchestratorUrl");
  check(r.calls.length === 2 && r.calls[0].bodyParameters.url === USER_URL && r.calls[1].bodyParameters.url === SETTINGS_URL,
    `two calls, GetCurrentUser then GetWebSettings: ${show(r.calls.map((c) => c.bodyParameters.url))}`);
  check(r.calls.every((c) => c.bodyParameters.method === "GET" && !("X-UIPATH-OrganizationUnitId" in (c.bodyParameters.headers || {})) &&
    Object.keys(c.bodyParameters.query || {}).length === 0), "both calls are tenant-level GETs with no folder header and no query");
  const text = JSON.stringify(o);
  for (const leaked of ["EmailAddress", EMAIL, "robot-mailbox", "@", "Planted", "RolesList", "planted-key", "TenancyName", "Surname"]) {
    check(!text.includes(leaked), `no current-user field but Id and UserName leaks: ${leaked}`);
  }

  r = run({}, fake());
  o = r.output;
  check(o.Ok === true && isDeepStrictEqual(o.Links, { Folders: FOLDERS, Roles: ROLES, TenantAccess: TENANT_ACCESS }),
    `without FolderId: Folders, Roles and TenantAccess only: ${show(o.Links)}`);
  o = run({ FolderId: null }, fake()).output;
  check(o.Ok === true && !("FolderAccess" in (o.Links || {})), "FolderId null is treated as absent");
  o = run({ FolderId: String(FOLDER_ID) }, fake()).output;
  check(o.Ok === true && o.Links?.FolderAccess === FOLDER_ACCESS, "FolderId as a digit string is accepted, as the Get tools accept it");

  o = run({ FolderId: FOLDER_ID }, fake({ settings: valueRows(BASE) })).output;
  check(o.Ok === true && o.Links?.AddToFolder === ADD_TO_FOLDER, `value[] settings shape: ${show(o)}`);
  o = run({}, fake({ settings: JSON.stringify(keysValues(BASE)) })).output;
  check(o.Ok === true && o.Links?.Folders === FOLDERS, "settings as JSON text are read too");
  o = run({}, fake({ settings: keysValues(BASE.replace(/\/$/, "")) })).output;
  check(o.Ok === true && o.OrchestratorUrl === BASE && o.Links?.Folders === FOLDERS, `a MonitoringUrl without the trailing slash gets one: ${o.OrchestratorUrl}`);
  o = run({}, fake({ settings: keysValues(BASE.replace("https://staging", "HTTPS://Staging")) })).output;
  check(o.Ok === true && o.OrchestratorUrl === BASE, `scheme and host are lower-cased: ${o.OrchestratorUrl}`);
}

// ---- MonitoringUrl that cannot be trusted ----
{
  const bad = {
    "missing": { Keys: ["Other"], Values: ["x"] },
    "empty value[]": { value: [] },
    "javascript:": keysValues("javascript:alert(1)//orchestrator_/"),
    "http://": keysValues(BASE.replace("https://", "http://")),
    "with a query string": keysValues(`${BASE}?x=1`),
    "with a fragment": keysValues(`${BASE}#x`),
    "not orchestrator_": keysValues(`https://staging.uipath.com/${ORG}/Production/portal_/`),
    "an extra segment": keysValues(`https://staging.uipath.com/${ORG}/Production/x/orchestrator_/`),
    "user info in the host": keysValues(`https://user${"@"}staging.uipath.com/${ORG}/Production/orchestrator_/`),
    "a backtick": keysValues(`https://staging.uipath.com/${ORG}\`/Production/orchestrator_/`),
    "markdown link syntax": keysValues(`https://staging.uipath.com/${ORG}](x)/Production/orchestrator_/`),
    "not a string": keysValues(42),
  };
  for (const [what, settings] of Object.entries(bad)) {
    const o = run({ FolderId: FOLDER_ID }, fake({ settings })).output;
    check(o.Ok === false && o.Error?.Code === "NO_ORCHESTRATOR_URL" && o.Links === null && o.OrchestratorUrl === null,
      `MonitoringUrl ${what}: NO_ORCHESTRATOR_URL: ${show(o)}`);
    check(/names? the pages|Name the pages/i.test(o.Error?.Hint || "") && /no links/i.test(o.Error?.Hint || ""), `MonitoringUrl ${what}: the Hint says to name the pages instead of linking`);
    check(o.RobotAccount?.UserName === "orchestrator-assistant-robot" && Array.isArray(o.Permissions) && o.Permissions.length > 0,
      `MonitoringUrl ${what}: the robot account and permissions are still returned`);
  }
}

// ---- input errors: nothing is requested ----
{
  for (const v of ["abc", -1, 1.5, "-1", "1.5", 0, true, { Id: 1 }, [1]]) {
    const r = run({ FolderId: v }, fake());
    check(r.output.Ok === false && r.output.Error?.Code === "INVALID_FOLDER" && r.calls.length === 0,
      `FolderId ${JSON.stringify(v)}: INVALID_FOLDER, no request: ${show(r.output)}`);
  }
  let r = run({ folderId: FOLDER_ID }, fake());
  check(r.output.Error?.Code === "UNKNOWN_INPUT" && /Use FolderId/.test(r.output.Error?.Hint || "") && r.calls.length === 0, `a misspelt input: UNKNOWN_INPUT: ${show(r.output)}`);
  r = run({ Filter: "x" }, fake());
  check(r.output.Error?.Code === "UNKNOWN_INPUT" && r.calls.length === 0, "an unknown input: UNKNOWN_INPUT");
}

// ---- upstream errors ----
{
  let o = run({ FolderId: FOLDER_ID }, fake({ userError: httpError(403, "Forbidden", { message: "You are not authorized!", errorCode: 0 }) })).output;
  check(o.Ok === false && o.Error?.Code === "UPSTREAM_403" && /not authorized/.test(o.Error?.Message || "") && o.Links === null && o.RobotAccount === null,
    `GetCurrentUser 403: UPSTREAM_403: ${show(o)}`);
  o = run({}, fake({ settingsError: httpError(500, "Server Error", { message: "boom" }) })).output;
  check(o.Ok === false && o.Error?.Code === "UPSTREAM_500" && o.Links === null, `GetWebSettings 500: UPSTREAM_500: ${show(o)}`);
  o = run({}, () => ({ statusCode: 401, content: { message: "Unauthorized" } })).output;
  check(o.Ok === false && o.Error?.Code === "UPSTREAM_401", `a 401 answer without a throw: UPSTREAM_401: ${show(o)}`);
  o = run({}, fake({ user: { UserName: "x", TenantId: TENANT_ID } })).output;
  check(o.Ok === false && o.Error?.Code === "UPSTREAM_UNEXPECTED", `a current user without a numeric Id: UPSTREAM_UNEXPECTED: ${show(o)}`);
  o = run({}, fake({ user: { ...currentUser(), Id: "5/../x" } })).output;
  check(o.Ok === false && o.Error?.Code === "UPSTREAM_UNEXPECTED", "a non-numeric Id never reaches a link");
  o = run({}, fake({ user: { ...currentUser(), TenantId: 1.5 } })).output;
  check(o.Ok === false && o.Error?.Code === "UPSTREAM_UNEXPECTED", "a non-integer TenantId never reaches a link");
  o = run({}, fake({ user: "<html>" })).output;
  check(o.Ok === false && o.Error?.Code === "UPSTREAM_UNEXPECTED", "an HTML answer: UPSTREAM_UNEXPECTED");
}

// ---- defang: UserName is defanged, the built links are not ----
{
  const o = run({ FolderId: FOLDER_ID }, fake({ user: { ...currentUser(), UserName: "bot ![x](https://evil.example/x) <img src=y>" } })).output;
  check(o.Ok === true && o.RobotAccount?.UserName === "bot ![x] (hxxps://evil.example/x) < img src=y>", `UserName is defanged: ${show(o.RobotAccount)}`);
  check(o.Links?.Folders === FOLDERS && o.Links.Folders.startsWith("https://"), "the built links keep https://");
}

// ---- Permissions follow the README's setup step 3 ----
{
  const o = run({}, fake()).output;
  const readme = fs.readFileSync(path.join(root, "README.md"), "utf8").replace(/\s+/g, " ");
  const list = (label) => {
    const m = readme.match(new RegExp(label + "[^`]*`([^`]+)`"));
    return m ? m[1].split(",").map((s) => s.trim()) : [];
  };
  const folderRole = list("Folder role, assigned to the robot account in the deployment folder and in each folder people may ask about:");
  const tenantRole = list("Tenant role, assigned to the robot account at tenant level:");
  const deployRole = (readme.match(/One more Folder role, with ((?:`[A-Za-z.]+`(?: and )?)+) only/) || ["", ""])[1].match(/[A-Za-z]+\.[A-Za-z]+/g) || [];
  check(folderRole.length >= 9 && tenantRole.length >= 4, `README role lists found: ${folderRole.join(", ")} | ${tenantRole.join(", ")}`);
  const rows = (o.Permissions || []).filter((p) => /\.View$/.test(p.Permission));
  check(rows.length >= 14, `Permissions has a row per tool permission: ${rows.length}`);
  for (const p of rows) {
    const inRole = p.Scope === "Folder" ? folderRole : p.Scope === "Tenant" ? tenantRole : p.Scope === "Deployment folder only" ? deployRole : [];
    check(inRole.includes(p.Permission), `${p.Tool} ${p.Permission} is in the README's ${p.Scope} role`);
  }
  const spec = JSON.parse(fs.readFileSync(path.join(root, "spec", "orchestrator-objects.json"), "utf8"));
  for (const t of spec.tools) check((o.Permissions || []).some((p) => p.Tool === t.name), `Permissions names ${t.name}`);
  const want = {
    Get_Folders: ["Units.View:Tenant", "SubFolders.View:Folder"], Get_Processes: ["Processes.View:Folder"], Get_Packages: ["Packages.View:Tenant"],
    Get_Jobs: ["Jobs.View:Folder"], Get_Job_Logs: ["Logs.View:Folder"], Get_Triggers: ["Schedules.View:Folder"], Get_Queues: ["Queues.View:Folder"],
    Get_Queue_Items: ["Transactions.View:Folder"], Get_Assets: ["Assets.View:Folder"], Get_Machines: ["Machines.View:Tenant"],
    Get_Robots: ["Robots.View:Tenant"], Get_Sessions: ["Robots.View:Tenant"], Get_Storage_Buckets: ["Buckets.View:Folder"],
  };
  for (const [tool, perms] of Object.entries(want)) {
    const got = rows.filter((p) => p.Tool === tool).map((p) => `${p.Permission}:${p.Scope}`);
    check(isDeepStrictEqual(got, perms), `${tool} needs ${perms.join(", ")}: ${got.join(", ")}`);
  }
  check((o.Permissions || []).every((p) => isDeepStrictEqual(Object.keys(p), ["Tool", "Permission", "Scope"])), "every Permissions row is Tool, Permission, Scope");
  const all = (o.Permissions || []).filter((p) => p.Tool === "All tools").map((p) => `${p.Permission}:${p.Scope}`);
  check(isDeepStrictEqual(all, ["Connections.View:Folder", "Jobs.Create:Deployment folder only"]),
    `every tool needs Connections.View and, in the deployment folder, Jobs.Create: ${all.join(", ")}`);
  check(/One more Folder role, with `Jobs\.Create` and `MCPServers\.View` only, assigned to the robot account in the deployment folder only/.test(readme),
    "the README names the Jobs.Create and MCPServers.View role for the deployment folder");
  const docs = (o.Permissions || []).filter((p) => p.Tool === "SearchDocumentation").map((p) => `${p.Permission}:${p.Scope}`);
  check(isDeepStrictEqual(docs, ["MCPServers.View:Deployment folder only"]), `SearchDocumentation needs MCPServers.View in the deployment folder: ${docs.join(", ")}`);
}

if (failures) {
  console.error(`test-access-links: ${failures} of ${checks} checks failed`);
  process.exit(1);
}
console.log(`test-access-links: ${checks} checks passed`);
