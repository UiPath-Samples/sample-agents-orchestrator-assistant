// Checks tools/validate.js: the per-tool request check that runs before any call
// to Orchestrator. Each row runs the body for one tool spec, exactly as the API
// workflow will after the __SPEC__ / __META__ replacements.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { loadBody } from "./lib/load-body.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const bodyPath = path.join(root, "tools", "validate.js");
const spec = JSON.parse(fs.readFileSync(path.join(root, "spec", "orchestrator-objects.json"), "utf8"));
const byName = Object.fromEntries(spec.tools.map((t) => [t.name, t]));

let failures = 0;
let checks = 0;
const check = (ok, msg) => { checks++; if (!ok) { failures++; console.error(`FAIL: ${msg}`); } };

if (!fs.existsSync(bodyPath)) {
  console.error(`FAIL: ${bodyPath} is missing`);
  process.exit(1);
}

const runners = {};
const runner = (tool) => {
  if (!runners[tool]) {
    runners[tool] = loadBody(bodyPath, {
      __SPEC__: JSON.stringify(byName[tool]),
      __META__: JSON.stringify(spec._meta),
    });
  }
  return runners[tool];
};
const run = (tool, input) => runner(tool)({ $workflow: { input }, $context: {}, $input: undefined });

const GUID = "6c2d0f1e-1234-4abc-9def-0123456789ab";
const sel = (tool) => byName[tool].defaultSelect.join(",");

// { tool, input, ok, code?, expect? }
// expect: endpoint / headers / query are compared exactly; queryHas maps a query key
// to a substring; hintHas / messageHas are substrings of the error text.
const rows = [
  // defaults and key reads
  { tool: "Get_Jobs", input: {}, ok: true, expect: { endpoint: "/odata/Jobs", headers: {}, query: { $select: sel("Get_Jobs"), $top: "50", $count: "true" } } },
  { tool: "Get_Jobs", input: { Id: 20449818 }, ok: true, expect: { endpoint: "/odata/Jobs(20449818)", headers: {}, query: { $select: sel("Get_Jobs") } } },
  { tool: "Get_Jobs", input: { Id: "20449818" }, ok: true, expect: { endpoint: "/odata/Jobs(20449818)" } },
  { tool: "Get_Jobs", input: { Id: "abc" }, ok: false, code: "INVALID_ID" },
  { tool: "Get_Jobs", input: { Id: 1.5 }, ok: false, code: "INVALID_ID" },
  { tool: "Get_Jobs", input: { Id: -3 }, ok: false, code: "INVALID_ID" },
  { tool: "Get_Jobs", input: { Id: "12)/Robot" }, ok: false, code: "INVALID_ID" },
  { tool: "Get_Jobs", input: { Id: true }, ok: false, code: "INVALID_ID" },
  { tool: "Get_Folders", input: { Id: GUID }, ok: false, code: "INVALID_ID" },
  { tool: "Get_Folders", input: { Id: 7 }, ok: true, expect: { endpoint: "/odata/Folders(7)", headers: {} } },
  { tool: "Get_Packages", input: { FolderId: 3, Id: "S-RPA-91.SID.Failed.Downloads" }, ok: true, expect: { endpoint: "/odata/Processes('S-RPA-91.SID.Failed.Downloads')", headers: { "X-UIPATH-OrganizationUnitId": "3" } } },
  { tool: "Get_Packages", input: { FolderId: 3, Id: "a'b" }, ok: false, code: "INVALID_ID" },
  { tool: "Get_Packages", input: { FolderId: 3, Id: "a(b)" }, ok: false, code: "INVALID_ID" },
  { tool: "Get_Packages", input: { FolderId: 3, Id: "a/b" }, ok: false, code: "INVALID_ID" },
  { tool: "Get_Packages", input: { FolderId: 3, Id: "a?$expand=x" }, ok: false, code: "INVALID_ID" },
  { tool: "Get_Packages", input: { FolderId: 3, Id: "a#b" }, ok: false, code: "INVALID_ID" },
  { tool: "Get_Packages", input: { FolderId: 3, Id: "x".repeat(257) }, ok: false, code: "INVALID_ID" },
  { tool: "Get_Packages", input: { FolderId: 3, Id: 5 }, ok: false, code: "INVALID_ID" },
  { tool: "Get_Jobs", input: { Id: 5, Filter: "State eq 'Faulted'" }, ok: false, code: "UNKNOWN_INPUT" },
  { tool: "Get_Jobs", input: { Id: 5, Top: 10 }, ok: false, code: "UNKNOWN_INPUT" },
  { tool: "Get_Jobs", input: { Id: 5, Select: "Id,Info" }, ok: true, expect: { query: { $select: "Id,Info" } } },

  // folders
  { tool: "Get_Triggers", input: {}, ok: false, code: "MISSING_FOLDER" },
  { tool: "Get_Triggers", input: { FolderId: 12 }, ok: true, expect: { endpoint: "/odata/ProcessSchedules", headers: { "X-UIPATH-OrganizationUnitId": "12" } } },
  { tool: "Get_Triggers", input: { FolderId: "12" }, ok: true, expect: { headers: { "X-UIPATH-OrganizationUnitId": "12" } } },
  { tool: "Get_Triggers", input: { FolderId: -1 }, ok: false, code: "INVALID_FOLDER" },
  { tool: "Get_Triggers", input: { FolderId: 0 }, ok: false, code: "INVALID_FOLDER" },
  { tool: "Get_Triggers", input: { FolderId: 1.5 }, ok: false, code: "INVALID_FOLDER" },
  { tool: "Get_Triggers", input: { FolderId: "12; drop" }, ok: false, code: "INVALID_FOLDER" },
  { tool: "Get_Triggers", input: { FolderId: "Shared" }, ok: false, code: "INVALID_FOLDER" },
  { tool: "Get_Triggers", input: { FolderId: null }, ok: false, code: "MISSING_FOLDER" },
  { tool: "Get_Triggers", input: { FolderId: "" }, ok: false, code: "MISSING_FOLDER" },
  { tool: "Get_Jobs", input: { FolderId: 4 }, ok: true, expect: { headers: { "X-UIPATH-OrganizationUnitId": "4" } } },
  { tool: "Get_Folders", input: { FolderId: 4 }, ok: false, code: "INVALID_FOLDER", expect: { hintHas: "ParentId" } },
  { tool: "Get_Folders", input: { FolderId: null, Filter: "", Select: "", OrderBy: null, Top: "", Skip: null }, ok: true, expect: { query: { $select: sel("Get_Folders"), $top: "50", $count: "true" } } },

  // secrets and hidden fields
  { tool: "Get_Jobs", input: { Filter: "Robot/Password ne null" }, ok: false, code: "INVALID_FILTER_FIELD" },
  { tool: "Get_Jobs", input: { Filter: "robot/password ne null" }, ok: false, code: "INVALID_FILTER_FIELD" },
  { tool: "Get_Jobs", input: { Filter: "ROBOT/PASSWORD ne null" }, ok: false, code: "INVALID_FILTER_FIELD" },
  { tool: "Get_Jobs", input: { Filter: "Robot / Password ne null" }, ok: false, code: "INVALID_FILTER_FIELD" },
  { tool: "Get_Jobs", input: { Filter: "contains(Robot/Password,'a')" }, ok: false, code: "INVALID_FILTER_FIELD" },
  { tool: "Get_Jobs", input: { Filter: "contains(Info,'a')" }, ok: false, code: "INVALID_FILTER_FIELD" },
  { tool: "Get_Jobs", input: { Filter: "startswith(tolower(InputArguments),'{')" }, ok: false, code: "INVALID_FILTER_FIELD" },
  { tool: "Get_Jobs", input: { Filter: "Robots/any(r: r/Name eq 'x')" }, ok: false, code: "INVALID_FILTER_FIELD" },
  { tool: "Get_Jobs", input: { Filter: "any(r: r eq 'x')" }, ok: false },
  { tool: "Get_Jobs", input: { Filter: "$root/Users(1)/Name eq 'x'" }, ok: false },
  { tool: "Get_Jobs", input: { Filter: "State eq @p1" }, ok: false },
  { tool: "Get_Jobs", input: { Filter: "Password eq 'x'" }, ok: false, code: "INVALID_FILTER_FIELD" },
  { tool: "Get_Jobs", input: { Filter: "State(1) eq 'x'" }, ok: false, code: "INVALID_FILTER_FIELD" },
  { tool: "Get_Assets", input: { FolderId: 3, Filter: "CredentialUsername eq 'admin'" }, ok: false, code: "INVALID_FILTER_FIELD" },
  { tool: "Get_Assets", input: { FolderId: 3, Filter: "StringValue eq 'x'" }, ok: false, code: "INVALID_FILTER_FIELD" },
  { tool: "Get_Assets", input: { FolderId: 3, Select: "Name,SecretValue" }, ok: false, code: "INVALID_SELECT_FIELD" },
  // A value field brings ValueType with it: the shape step drops values without it.
  { tool: "Get_Assets", input: { FolderId: 3, Select: "Name, StringValue" }, ok: true, expect: { query: { $select: "Name,StringValue,ValueType", $top: "50", $count: "true" } } },
  { tool: "Get_Assets", input: { FolderId: 3, Select: "Name,IntValue,BoolValue" }, ok: true, expect: { query: { $select: "Name,IntValue,BoolValue,ValueType", $top: "50", $count: "true" } } },
  { tool: "Get_Assets", input: { FolderId: 3, Select: "ValueType,Value" }, ok: true, expect: { query: { $select: "ValueType,Value", $top: "50", $count: "true" } } },
  { tool: "Get_Assets", input: { FolderId: 3, Select: "Name" }, ok: true, expect: { query: { $select: "Name", $top: "50", $count: "true" } } },
  { tool: "Get_Assets", input: { FolderId: 3, Id: 7, Select: "JsonValue" }, ok: true, expect: { query: { $select: "JsonValue,ValueType" } } },
  { tool: "Get_Queue_Items", input: { FolderId: 3, Select: "Id,Output" }, ok: true, expect: { query: { $select: "Id,Output", $top: "50", $count: "true" } } },
  { tool: "Get_Assets", input: { FolderId: 3, OrderBy: "CredentialUsername" }, ok: false, code: "INVALID_ORDERBY_FIELD" },
  { tool: "Get_Jobs", input: { Select: "Id,State,InputArguments" }, ok: true, expect: { query: { $select: "Id,State,InputArguments", $top: "50", $count: "true" } } },
  { tool: "Get_Jobs", input: { Select: "*" }, ok: false, code: "INVALID_SELECT_FIELD" },
  { tool: "Get_Jobs", input: { Select: "Id,Robot/Password" }, ok: false, code: "INVALID_SELECT_FIELD" },
  { tool: "Get_Jobs", input: { Select: "Id&$expand=Robot" }, ok: false, code: "INVALID_SELECT_FIELD" },
  { tool: "Get_Jobs", input: { Select: "Id,$filter=Robot/Password ne null" }, ok: false, code: "INVALID_SELECT_FIELD" },
  { tool: "Get_Jobs", input: { Select: "id,state" }, ok: false, code: "INVALID_SELECT_FIELD", expect: { hintHas: "case-sensitive" } },
  { tool: "Get_Jobs", input: { Select: " Id , State ,, " }, ok: true, expect: { query: { $select: "Id,State", $top: "50", $count: "true" } } },
  { tool: "Get_Jobs", input: { Select: "Status" }, ok: false, code: "INVALID_SELECT_FIELD", expect: { hintHas: "State" } },
  { tool: "Get_Jobs", input: { Select: 5 }, ok: false, code: "INVALID_SELECT_FIELD" },

  // literals inside strings are data, not field references
  { tool: "Get_Jobs", input: { Filter: "ReleaseName eq 'Password'" }, ok: true, expect: { queryHas: { $filter: "ReleaseName eq 'Password'" } } },
  { tool: "Get_Jobs", input: { Filter: "ReleaseName eq 'Robot/Password eq ''x'''" }, ok: true },
  { tool: "Get_Jobs", input: { Filter: "contains(ReleaseName,'Info') and (State eq 'Faulted' or State eq 'Stopped')" }, ok: true },
  { tool: "Get_Jobs", input: { Filter: "ReleaseName eq 'open" }, ok: false, code: "INVALID_FILTER_LITERAL" },
  // %, & and # inside string literals are refused, whatever the HTTP step's encoding
  { tool: "Get_Jobs", input: { Filter: "ReleaseName eq 'x%27 or Robot%2FPassword ne null or %27'" }, ok: false, code: "INVALID_FILTER_LITERAL", expect: { hintHas: "contains(" } },
  { tool: "Get_Jobs", input: { Filter: "ReleaseName eq '100%'" }, ok: false, code: "INVALID_FILTER_LITERAL" },
  { tool: "Get_Jobs", input: { Filter: "ReleaseName eq 'a&$expand=Robot'" }, ok: false, code: "INVALID_FILTER_LITERAL" },
  { tool: "Get_Jobs", input: { Filter: "contains(ReleaseName,'R&D')" }, ok: false, code: "INVALID_FILTER_LITERAL" },
  // + arrives at Orchestrator as a space (checked live), so 'C++' would match 'C  '.
  { tool: "Get_Jobs", input: { Filter: "contains(ReleaseName,'C++')" }, ok: false, code: "INVALID_FILTER_LITERAL" },
  { tool: "Get_Jobs", input: { Filter: "ReleaseName eq 'a#b'" }, ok: false, code: "INVALID_FILTER_LITERAL" },
  { tool: "Get_Jobs", input: { Filter: "ReleaseName eq 'x' and Reference eq 'y#'" }, ok: false, code: "INVALID_FILTER_LITERAL" },
  { tool: "Get_Jobs", input: { Filter: "ReleaseName eq 'a' & 'b'" }, ok: false, code: "INVALID_FILTER_LITERAL" },
  { tool: "Get_Jobs", input: { Filter: "contains(ReleaseName,'R and D')" }, ok: true },
  { tool: "Get_Jobs", input: { Filter: "ReleaseName eq \"x\"" }, ok: false, code: "INVALID_FILTER_LITERAL" },

  // enums and literals
  { tool: "Get_Jobs", input: { Filter: "State eq 'successful'" }, ok: false, code: "INVALID_FILTER_ENUM", expect: { hintHas: "Successful" } },
  { tool: "Get_Jobs", input: { Filter: "'Failed' eq State" }, ok: false, code: "INVALID_FILTER_ENUM" },
  { tool: "Get_Jobs", input: { Filter: "State ne 'Failed'" }, ok: false, code: "INVALID_FILTER_ENUM", expect: { hintHas: "Faulted" } },
  { tool: "Get_Jobs", input: { Filter: "State eq 'Faulted' and CreationTime ge 2026-09-01T00:00:00Z" }, ok: true },
  { tool: "Get_Jobs", input: { Filter: "StartTime ge datetime'2026-08-21T10:05:00Z'" }, ok: false, code: "INVALID_FILTER_LITERAL" },
  { tool: "Get_Jobs", input: { Filter: "StartTime ge datetimeoffset'2026-08-21T10:05:00Z'" }, ok: false, code: "INVALID_FILTER_LITERAL" },
  { tool: "Get_Jobs", input: { Filter: "Key eq guid'" + GUID + "'" }, ok: false, code: "INVALID_FILTER_LITERAL" },
  { tool: "Get_Jobs", input: { Filter: "Key eq " + GUID }, ok: true },
  { tool: "Get_Jobs", input: { Filter: "Key eq " + GUID.toUpperCase() }, ok: true },
  { tool: "Get_Jobs", input: { Filter: "Id gt 100 and Id le -5" }, ok: true },
  { tool: "Get_Jobs", input: { Filter: "State in ('Faulted','Stopped')" }, ok: false, code: "INVALID_FILTER_LITERAL", expect: { hintHas: " or " } },
  { tool: "Get_Jobs", input: { Filter: "Status eq 'Faulted'" }, ok: false, code: "INVALID_FILTER_FIELD", expect: { hintHas: "State" } },
  { tool: "Get_Jobs", input: { Filter: "(State eq 'Faulted'" }, ok: false, code: "INVALID_FILTER_LITERAL" },
  { tool: "Get_Jobs", input: { Filter: "State eq 'Faulted')" }, ok: false, code: "INVALID_FILTER_LITERAL" },
  { tool: "Get_Jobs", input: { Filter: "State eq 'Faulted'\u0000" }, ok: false, code: "INVALID_FILTER_LITERAL" },
  { tool: "Get_Jobs", input: { Filter: 12 }, ok: false, code: "INVALID_FILTER_FIELD" },
  { tool: "Get_Queue_Items", input: { FolderId: 3, Filter: "State eq 'Failed'" }, ok: false, code: "INVALID_FILTER_FIELD", expect: { hintHas: "Status" } },
  { tool: "Get_Queue_Items", input: { FolderId: 3, Filter: "Status eq 'Failed' and QueueDefinitionId eq 34192" }, ok: true },
  { tool: "Get_Queues", input: { FolderId: 3, Filter: "Status eq 'x'" }, ok: false, code: "INVALID_FILTER_FIELD", expect: { hintHas: "no status field" } },

  // page size
  // Orchestrator answers 400 to these on /odata/QueueItems, so they are refused before the call.
  { tool: "Get_Queue_Items", input: { FolderId: 3, Filter: "CreationTime ge 2026-09-01T00:00:00Z" }, ok: false, code: "INVALID_FILTER_FIELD", expect: { hintHas: "cannot be filtered" } },
  { tool: "Get_Queue_Items", input: { FolderId: 3, Filter: "StartProcessing ge 2026-09-01T00:00:00Z" }, ok: false, code: "INVALID_FILTER_FIELD" },
  { tool: "Get_Queue_Items", input: { FolderId: 3, Filter: "RetryNumber ge 1" }, ok: false, code: "INVALID_FILTER_FIELD" },
  { tool: "Get_Queue_Items", input: { FolderId: 3, OrderBy: "CreationTime desc" }, ok: false, code: "INVALID_ORDERBY_FIELD", expect: { hintHas: "cannot be sorted" } },
  { tool: "Get_Queue_Items", input: { FolderId: 3, Filter: "QueueDefinitionId eq 34192 and Status eq 'New'", OrderBy: "Id desc" }, ok: true, expect: { queryHas: { $orderby: "Id desc" } } },
  { tool: "Get_Queue_Items", input: { FolderId: 3, Select: "Id,CreationTime,StartProcessing,RetryNumber" }, ok: true },
  { tool: "Get_Folders", input: { Filter: "IsPersonal eq true" }, ok: false, code: "INVALID_FILTER_FIELD", expect: { hintHas: "FolderType" } },
  { tool: "Get_Folders", input: { Select: "Id,IsPersonal" }, ok: false, code: "INVALID_SELECT_FIELD" },
  { tool: "Get_Folders", input: { Filter: "FolderType eq 'Personal'" }, ok: true },
  { tool: "Get_Processes", input: { FolderId: 3, Filter: "IsLatestVersion eq true" }, ok: false, code: "INVALID_FILTER_FIELD" },
  { tool: "Get_Processes", input: { FolderId: 3, Select: "Id,ProcessVersion,IsLatestVersion" }, ok: true },
  { tool: "Get_Packages", input: { Filter: "IsActive eq true" }, ok: false, code: "INVALID_FILTER_FIELD" },
  { tool: "Get_Packages", input: { OrderBy: "Title" }, ok: false, code: "INVALID_ORDERBY_FIELD" },
  { tool: "Get_Packages", input: { Filter: "Title eq 'InvoiceRun'", OrderBy: "Published desc" }, ok: true },
  { tool: "Get_Queue_Items", input: { FolderId: 3, Top: 101 }, ok: false, code: "INVALID_TOP" },
  { tool: "Get_Queue_Items", input: { FolderId: 3, Top: 100 }, ok: true, expect: { queryHas: { $top: "100" } } },
  { tool: "Get_Jobs", input: { Top: 1000 }, ok: true },
  { tool: "Get_Jobs", input: { Top: 1001 }, ok: false, code: "INVALID_TOP" },
  { tool: "Get_Jobs", input: { Top: 0 }, ok: false, code: "INVALID_TOP" },
  { tool: "Get_Jobs", input: { Top: "50" }, ok: true, expect: { queryHas: { $top: "50" } } },
  { tool: "Get_Jobs", input: { Top: "50&$expand=Robot" }, ok: false, code: "INVALID_TOP" },
  { tool: "Get_Jobs", input: { Top: 2.5 }, ok: false, code: "INVALID_TOP" },
  { tool: "Get_Jobs", input: { Top: "1e2" }, ok: false, code: "INVALID_TOP" },
  { tool: "Get_Jobs", input: { Skip: -1 }, ok: false, code: "INVALID_SKIP" },
  { tool: "Get_Jobs", input: { Skip: "ten" }, ok: false, code: "INVALID_SKIP" },
  { tool: "Get_Jobs", input: { OrderBy: "CreationTime desc", Skip: 50 }, ok: true, expect: { query: { $select: sel("Get_Jobs"), $top: "50", $count: "true", $orderby: "CreationTime desc", $skip: "50" } } },
  { tool: "Get_Jobs", input: { OrderBy: "CreationTime DESC, Id" }, ok: true, expect: { queryHas: { $orderby: "CreationTime desc,Id" } } },
  { tool: "Get_Jobs", input: { OrderBy: "Info desc" }, ok: false, code: "INVALID_ORDERBY_FIELD" },
  { tool: "Get_Jobs", input: { OrderBy: "CreationTime sideways" }, ok: false, code: "INVALID_ORDERBY_FIELD" },
  { tool: "Get_Jobs", input: { OrderBy: "Robot/Name" }, ok: false, code: "INVALID_ORDERBY_FIELD" },

  // required inputs
  { tool: "Get_Job_Logs", input: { FolderId: 3 }, ok: false, code: "MISSING_INPUT" },
  { tool: "Get_Job_Logs", input: { FolderId: 3, JobKey: "not-a-guid" }, ok: false, code: "MISSING_INPUT" },
  { tool: "Get_Job_Logs", input: { FolderId: 3, JobKey: GUID + "') or (1 eq 1" }, ok: false, code: "MISSING_INPUT" },
  { tool: "Get_Job_Logs", input: { FolderId: 3, JobKey: GUID }, ok: true, expect: { endpoint: "/odata/RobotLogs", queryHas: { $filter: "JobKey eq " + GUID } } },
  { tool: "Get_Job_Logs", input: { FolderId: 3, JobKey: GUID, Filter: "TimeStamp ge 2026-09-01T00:00:00Z" }, ok: true, expect: { queryHas: { $filter: "(JobKey eq " + GUID + ") and (TimeStamp ge 2026-09-01T00:00:00Z)" } } },
  { tool: "Get_Job_Logs", input: { FolderId: 3, JobKey: GUID, Filter: "Level eq 'Error'" }, ok: false, code: "INVALID_FILTER_FIELD", expect: { hintHas: "Not filterable here" } },
  { tool: "Get_Job_Logs", input: { FolderId: 3, JobKey: GUID, Filter: "TimeStamp ge 2026-01-01T00:00:00Z) or (TimeStamp ge 2026-01-01T00:00:00Z" }, ok: false, code: "INVALID_FILTER_LITERAL" },
  { tool: "Get_Job_Logs", input: { FolderId: 3, JobKey: GUID, Top: 1000 }, ok: true },
  { tool: "Get_Job_Logs", input: { FolderId: 3, JobKey: GUID, Select: "Message" }, ok: true },
  { tool: "Get_Job_Logs", input: { JobKey: GUID }, ok: false, code: "MISSING_FOLDER" },
  { tool: "Get_Job_Logs", input: { FolderId: 3, Id: 9, JobKey: GUID }, ok: false, code: "UNKNOWN_INPUT" },
  { tool: "Get_Job_Logs", input: { FolderId: 3, Id: 9 }, ok: false, code: "UNKNOWN_INPUT", expect: { messageHas: "Id is not supported" } },
  { tool: "Get_Job_Logs", input: { FolderId: 3, Id: 9, Select: "Id" }, ok: false, code: "UNKNOWN_INPUT" },
  { tool: "Get_Jobs", input: { JobKey: GUID }, ok: false, code: "UNKNOWN_INPUT" },

  // inputs that are never accepted
  { tool: "Get_Jobs", input: { Endpoint: "/odata/Users" }, ok: false, code: "UNKNOWN_INPUT" },
  { tool: "Get_Jobs", input: { Expand: "Robot" }, ok: false, code: "UNKNOWN_INPUT" },
  { tool: "Get_Jobs", input: { $expand: "Robot" }, ok: false, code: "UNKNOWN_INPUT" },
  { tool: "Get_Jobs", input: { Count: false }, ok: false, code: "UNKNOWN_INPUT" },
  { tool: "Get_Jobs", input: { Apply: "groupby((State))" }, ok: false, code: "UNKNOWN_INPUT" },
  { tool: "Get_Jobs", input: { Search: "x" }, ok: false, code: "UNKNOWN_INPUT" },
  { tool: "Get_Jobs", input: { Format: "xml" }, ok: false, code: "UNKNOWN_INPUT" },
  { tool: "Get_Jobs", input: { Compute: "x" }, ok: false, code: "UNKNOWN_INPUT" },
  { tool: "Get_Jobs", input: { Headers: { Authorization: "x" } }, ok: false, code: "UNKNOWN_INPUT" },
  { tool: "Get_Jobs", input: { Query: { $expand: "Robot" } }, ok: false, code: "UNKNOWN_INPUT" },
  { tool: "Get_Jobs", input: { filter: "State eq 'Faulted'" }, ok: false, code: "UNKNOWN_INPUT", expect: { hintHas: "Filter" } },
  { tool: "Get_Jobs", input: { $filter: "State eq 'Faulted'" }, ok: false, code: "UNKNOWN_INPUT", expect: { hintHas: "Filter" } },
  { tool: "Get_Jobs", input: JSON.parse('{"__proto__": {"x": 1}}'), ok: false, code: "UNKNOWN_INPUT" },
  { tool: "Get_Jobs", input: { constructor: "x" }, ok: false, code: "UNKNOWN_INPUT" },
  { tool: "Get_Jobs", input: { Filter: "constructor eq 1" }, ok: false, code: "INVALID_FILTER_FIELD" },
  { tool: "Get_Jobs", input: { Select: "toString" }, ok: false, code: "INVALID_SELECT_FIELD" },
  { tool: "Get_Jobs", input: { OrderBy: "hasOwnProperty" }, ok: false, code: "INVALID_ORDERBY_FIELD" },
];

const show = (r) => JSON.stringify(r).slice(0, 300);
for (const row of rows) {
  const label = `${row.tool} ${JSON.stringify(row.input)}`;
  let r;
  try { r = run(row.tool, row.input); } catch (e) { check(false, `${label} threw ${e.message}`); continue; }
  if (row.ok) {
    check(r && r.ready === true, `${label} should be ready, got ${show(r)}`);
  } else {
    check(r && r.ready === false && r.error && typeof r.error.message === "string" && typeof r.error.hint === "string",
      `${label} should fail with an error object, got ${show(r)}`);
    if (row.code) check(r && r.error && r.error.code === row.code, `${label} code ${row.code}, got ${show(r)}`);
  }
  const e = row.expect || {};
  if (e.endpoint !== undefined) check(r.endpoint === e.endpoint, `${label} endpoint ${e.endpoint}, got ${r.endpoint}`);
  if (e.headers !== undefined) check(isDeepStrictEqual(r.headers, e.headers), `${label} headers ${JSON.stringify(e.headers)}, got ${JSON.stringify(r.headers)}`);
  if (e.query !== undefined) check(isDeepStrictEqual(r.query, e.query), `${label} query ${JSON.stringify(e.query)}, got ${JSON.stringify(r.query)}`);
  for (const [k, v] of Object.entries(e.queryHas || {})) check(r.query && typeof r.query[k] === "string" && r.query[k].includes(v), `${label} query.${k} contains ${v}, got ${JSON.stringify(r.query)}`);
  if (e.messageHas) check(r.error && r.error.message.includes(e.messageHas), `${label} message contains ${e.messageHas}, got ${show(r)}`);
  if (e.hintHas) check(r.error && r.error.hint.includes(e.hintHas), `${label} hint contains ${e.hintHas}, got ${show(r)}`);
}

// Spec-wide properties: every tool, every forbidden name, every hidden field.
const FORBIDDEN = ["ClientSecret", "LicenseKey", "Password", "CredentialPassword", "CredentialUsername", "SecretValue",
  "CredentialStoreId", "CredentialType", "Secret", "AdminPassword"];
for (const t of spec.tools) {
  const base = {};
  if (t.folder === "required") base.FolderId = 7;
  for (const req of t.requiredInputs || []) base[req.name] = GUID;
  const ok = run(t.name, base);
  check(ok.ready === true, `${t.name} with minimal inputs is ready, got ${show(ok)}`);
  if (!ok.ready) continue;
  check(ok.endpoint === t.endpoint, `${t.name} endpoint is ${t.endpoint}`);
  check(ok.query.$select === t.defaultSelect.join(","), `${t.name} default $select is defaultSelect`);
  check(ok.query.$top === String(spec._meta.topDefault) && ok.query.$count === "true", `${t.name} default $top/$count`);
  for (const f of t.optIn) check(!ok.query.$select.split(",").includes(f), `${t.name} default $select omits opt-in ${f}`);
  check(run(t.name, { ...base, Top: t.topMax }).ready === true, `${t.name} Top ${t.topMax} accepted`);
  check(run(t.name, { ...base, Top: t.topMax + 1 }).error?.code === "INVALID_TOP", `${t.name} Top ${t.topMax + 1} refused`);
  check(run(t.name, { ...base, Select: t.fields.join(",") }).ready === true, `${t.name} every field selectable by name`);

  for (const f of FORBIDDEN) {
    for (const v of [f, f.toLowerCase(), f.toUpperCase()]) {
      check(run(t.name, { ...base, Select: v }).error?.code === "INVALID_SELECT_FIELD", `${t.name} Select ${v} refused`);
      check(run(t.name, { ...base, Filter: `${v} eq 'x'` }).error?.code === "INVALID_FILTER_FIELD", `${t.name} Filter ${v} refused`);
      check(run(t.name, { ...base, Filter: `contains(${v},'x')` }).error?.code === "INVALID_FILTER_FIELD", `${t.name} Filter contains(${v}) refused`);
      check(run(t.name, { ...base, OrderBy: `${v} desc` }).error?.code === "INVALID_ORDERBY_FIELD", `${t.name} OrderBy ${v} refused`);
    }
  }
  for (const f of t.fields) {
    const filterable = t.filterable.includes(f);
    const r = run(t.name, { ...base, Filter: `${f} eq null` });
    check(filterable ? r.ready === true : r.error?.code === "INVALID_FILTER_FIELD", `${t.name} Filter on ${f} ${filterable ? "allowed" : "refused"}, got ${show(r)}`);
    const sortable = t.sortable.includes(f);
    const o = run(t.name, { ...base, OrderBy: f });
    check(sortable ? o.ready === true : o.error?.code === "INVALID_ORDERBY_FIELD", `${t.name} OrderBy ${f} ${sortable ? "allowed" : "refused"}`);
  }
  for (const [field, values] of Object.entries(t.enums)) {
    if (!t.filterable.includes(field)) continue;
    check(run(t.name, { ...base, Filter: `${field} eq '${values[0]}'` }).ready === true, `${t.name} ${field} eq '${values[0]}' allowed`);
    check(run(t.name, { ...base, Filter: `${field} eq 'NotAValue'` }).error?.code === "INVALID_FILTER_ENUM", `${t.name} ${field} bad enum refused`);
  }
  if (t.folder === "required") check(run(t.name, {}).error?.code === "MISSING_FOLDER", `${t.name} requires a folder`);
}

// The body must run in the workflow's JavaScript step: no modules, no Node APIs.
const body = fs.readFileSync(bodyPath, "utf8");
check(!/\brequire\s*\(|^\s*import\s|\bprocess\.|\bBuffer\b|\bglobalThis\b/m.test(body), "validate.js uses no Node or module APIs");

if (failures) { console.error(`test-validate: ${failures}/${checks} check(s) failed`); process.exit(1); }
console.log(`test-validate: ${checks} checks passed (${rows.length} fixture rows)`);
