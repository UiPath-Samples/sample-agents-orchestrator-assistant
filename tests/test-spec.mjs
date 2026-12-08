// Checks spec/orchestrator-objects.json: the only place a field is allowed.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const specPath = path.join(root, "spec", "orchestrator-objects.json");
let failures = 0;
const check = (ok, msg) => { if (!ok) { failures++; console.error(`FAIL: ${msg}`); } };

if (!fs.existsSync(specPath)) {
  console.error(`FAIL: spec file missing: ${specPath}`);
  process.exit(1);
}
const spec = JSON.parse(fs.readFileSync(specPath, "utf8"));

const NAMES = ["Get_Folders", "Get_Processes", "Get_Packages", "Get_Jobs", "Get_Job_Logs", "Get_Triggers",
  "Get_Queues", "Get_Queue_Items", "Get_Assets", "Get_Machines", "Get_Robots", "Get_Sessions", "Get_Storage_Buckets"];
const FORBIDDEN = ["ClientSecret", "LicenseKey", "Password", "CredentialPassword", "CredentialUsername", "SecretValue",
  "CredentialStoreId", "CredentialType", "Secret", "AdminPassword"].map((s) => s.toLowerCase());
const REDACT = /password|secret|licensekey|clientsecret|token|api[-_]?key|credentialusername|pwd|private[-_]?key|access[-_]?key|connectionstring/i;
const FREE_TEXT = {
  Get_Jobs: ["InputArguments", "OutputArguments", "Info"],
  Get_Job_Logs: ["Message"],
  Get_Queue_Items: ["SpecificContent", "Output", "ProcessingException"],
};
const ENDPOINTS = {
  Get_Folders: "/odata/Folders", Get_Processes: "/odata/Releases", Get_Packages: "/odata/Processes",
  Get_Jobs: "/odata/Jobs", Get_Job_Logs: "/odata/RobotLogs", Get_Triggers: "/odata/ProcessSchedules",
  Get_Queues: "/odata/QueueDefinitions", Get_Queue_Items: "/odata/QueueItems", Get_Assets: "/odata/Assets",
  Get_Machines: "/odata/Machines", Get_Robots: "/odata/Robots", Get_Sessions: "/odata/Sessions",
  Get_Storage_Buckets: "/odata/Buckets",
};

check(spec._meta && spec._meta.topDefault === 50, "_meta.topDefault is 50");
check(Array.isArray(spec._meta?.unsupportedOptions) && spec._meta.unsupportedOptions.length > 0, "_meta.unsupportedOptions present");
check(Array.isArray(spec.tools) && spec.tools.length === 13, "13 tools");
check(JSON.stringify((spec.tools || []).map((t) => t.name)) === JSON.stringify(NAMES), "tool names and order match design 5.2");

const byName = Object.fromEntries((spec.tools || []).map((t) => [t.name, t]));
const subset = (t, key) => (t[key] || []).forEach((f) => check(t.fields.includes(f), `${t.name}.${key} entry ${f} is in fields`));
const badName = (f) => FORBIDDEN.includes(f.toLowerCase()) || REDACT.test(f);

for (const t of spec.tools || []) {
  for (const k of ["name", "description", "endpoint", "folder", "keyType"]) check(typeof t[k] === "string" && t[k], `${t.name}.${k} is a non-empty string`);
  for (const k of ["fields", "filterable", "sortable", "defaultSelect", "optIn", "jsonStringFields"]) check(Array.isArray(t[k]), `${t.name}.${k} is an array`);
  check(["tenant", "required", "optional"].includes(t.folder), `${t.name}.folder valid`);
  check(["int", "guid", "string"].includes(t.keyType), `${t.name}.keyType valid`);
  check(t.endpoint === ENDPOINTS[t.name], `${t.name}.endpoint is ${ENDPOINTS[t.name]}`);
  check(Number.isInteger(t.topMax) && t.topMax > 0 && t.topMax <= 1000, `${t.name}.topMax in 1..1000`);
  check(t.enums && typeof t.enums === "object" && t.hints && typeof t.hints === "object", `${t.name} has enums and hints`);
  if (!Array.isArray(t.fields)) continue;
  for (const k of ["filterable", "sortable", "defaultSelect", "optIn", "jsonStringFields"]) subset(t, k);
  for (const k of Object.keys(t.enums || {})) check(t.fields.includes(k), `${t.name}.enums key ${k} is in fields`);
  for (const f of t.fields) check(!badName(f), `${t.name} field ${f} is forbidden`);
  for (const k of ["filterable", "sortable", "defaultSelect", "optIn"]) for (const f of t[k] || []) check(!badName(f), `${t.name}.${k} ${f} is forbidden`);
  for (const f of t.optIn || []) check(!(t.defaultSelect || []).includes(f), `${t.name}: ${f} is in both optIn and defaultSelect`);
  check((t.defaultSelect || []).length > 0 && t.defaultSelect.length <= 14, `${t.name}.defaultSelect is short and non-empty`);
  const text = JSON.stringify([t.description, t.hints, t.enums]);
  check(!/https?:\/\/|@[a-z0-9-]+\.[a-z]{2,}/i.test(text), `${t.name} text has no URL or email address`);
}

for (const [name, fields] of Object.entries(FREE_TEXT)) {
  for (const f of fields) check(byName[name]?.optIn.includes(f), `${name}.optIn has ${f}`);
}
check(byName.Get_Jobs?.jsonStringFields.includes("InputArguments") && byName.Get_Jobs.jsonStringFields.includes("OutputArguments"), "Get_Jobs jsonStringFields has InputArguments and OutputArguments");
check(byName.Get_Assets?.optIn.some((f) => /Value/.test(f)), "Get_Assets has opt-in value fields");
check(byName.Get_Assets && !byName.Get_Assets.defaultSelect.some((f) => /Value$/.test(f) && f !== "ValueType" && f !== "ValueScope"), "Get_Assets default fields carry no value fields");
check(byName.Get_Queue_Items?.topMax === 100, "Get_Queue_Items.topMax is 100");
check(byName.Get_Job_Logs?.topMax === 1000, "Get_Job_Logs.topMax is 1000");
const req = byName.Get_Job_Logs?.requiredInputs?.[0];
check(req && req.name === "JobKey" && req.type === "guid" && req.filter === "JobKey eq {value}", "Get_Job_Logs.requiredInputs[0] is JobKey");
check(!byName.Get_Job_Logs?.filterable.includes("Level"), "Get_Job_Logs.filterable has no Level");
check(byName.Get_Triggers?.folder === "required", "Get_Triggers.folder is required");
check(byName.Get_Folders?.folder === "tenant", "Get_Folders.folder is tenant");
check(byName.Get_Jobs?.folder === "optional", "Get_Jobs.folder is optional");

// Orchestrator answers HTTP 400 to these: "The property '<name>' cannot be used in the $filter
// (or $orderby) query option", and for IsPersonal "Could not find a property named ...". Each was
// asked of a live tenant, so a field listed here must not come back into the spec.
const REJECTED = {
  Get_Folders: { fields: ["IsPersonal"], filterable: ["IsPersonal"] },
  Get_Processes: { filterable: ["ProcessVersion", "IsLatestVersion", "IsProcessDeleted"] },
  Get_Packages: { filterable: ["IsActive", "TargetFramework"], sortable: ["Title"] },
  Get_Queue_Items: {
    filterable: ["Key", "RetryNumber", "CreationTime", "DeferDate", "DueDate", "StartProcessing", "EndProcessing", "ExecutorJobKey", "CreatorJobKey"],
    sortable: ["CreationTime"],
  },
};
for (const [tool, lists] of Object.entries(REJECTED)) {
  for (const [list, names] of Object.entries(lists)) {
    for (const name of names) check(!(byName[tool]?.[list] || []).includes(name), `${tool}.${list} does not list ${name}, which Orchestrator rejects`);
  }
}
check((byName.Get_Queue_Items?.sortable || []).includes("Id") && (byName.Get_Queue_Items?.filterable || []).includes("Id"), "Get_Queue_Items can still be filtered and sorted on Id");
check(/Id desc/.test(String(byName.Get_Queue_Items?.description)), "Get_Queue_Items description says how to read the newest items");

if (failures) { console.error(`${failures} check(s) failed`); process.exit(1); }
console.log("test-spec: all checks passed");
