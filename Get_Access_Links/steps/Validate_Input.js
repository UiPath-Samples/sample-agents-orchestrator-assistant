// Checks the one optional input, FolderId, the way the Get tools check theirs.
// Output: { ready: true, folderId: <positive whole number or null> } or
// { ready: false, error: { code, message, hint }, folderId: null }.
const ACCEPTED = ["FolderId"];
const own = function (obj, key) {
  return obj !== null && typeof obj === "object" && Object.keys(obj).indexOf(key) !== -1;
};
const absent = function (v) {
  return v === undefined || v === null || (typeof v === "string" && v.trim() === "");
};
const fail = function (code, message, hint) {
  return { ready: false, error: { code: code, message: message, hint: hint || "" }, folderId: null };
};
// Whole numbers arrive as JSON numbers or as plain digit strings; nothing else counts.
const toInt = function (v) {
  if (typeof v === "number") return Number.isSafeInteger(v) ? v : NaN;
  if (typeof v === "string" && /^\s*-?\d{1,15}\s*$/.test(v)) return Number(v.trim());
  return NaN;
};

let input = {};
if ($workflow && typeof $workflow === "object" && $workflow.input !== undefined && $workflow.input !== null) {
  input = $workflow.input;
} else if ($input !== undefined && $input !== null) {
  input = $input;
}
if (typeof input !== "object" || Array.isArray(input)) {
  return fail("UNKNOWN_INPUT", "Input must be an object of named inputs.", "Accepted inputs: " + ACCEPTED.join(", ") + ".");
}
const keys = Object.keys(input);
for (let k = 0; k < keys.length; k++) {
  const key = keys[k];
  if (ACCEPTED.indexOf(key) !== -1 || absent(input[key])) continue;
  const near = key.replace(/^\$/, "").toLowerCase() === "folderid";
  return fail("UNKNOWN_INPUT", String(key).slice(0, 100) + " is not an input of Get_Access_Links.",
    (near ? "Use FolderId (input names are case-sensitive). " : "") + "Accepted inputs: " + ACCEPTED.join(", ") + ".");
}
const raw = own(input, "FolderId") ? input["FolderId"] : undefined;
if (absent(raw)) return { ready: true, folderId: null };
const folderId = toInt(raw);
if (!(folderId >= 1)) {
  return fail("INVALID_FOLDER", "FolderId must be a folder's numeric Id (a positive whole number).",
    "Read folder Ids with Get_Folders; folder names, paths and keys are not accepted. Leave FolderId out when no folder is known.");
}
return { ready: true, folderId: folderId };
