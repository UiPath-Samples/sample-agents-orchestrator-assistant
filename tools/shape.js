// Shape step of one read-only Orchestrator Get tool. A function body: the
// generator replaces the spec placeholder with this tool's entry from
// spec/orchestrator-objects.json and the size placeholder with the output cap.
// Inputs, from $context.outputs:
//   Validate          { ready: true, endpoint, headers, query } or { ready: false, error }
//   Orchestrator_GET  { statusCode, content }   the HTTP step's result
//   Record_Error      { statusCode, message, errorCode }   only when the HTTP step threw
// Output, always (this step never throws):
//   { Ok, Items, Count, NextSkip, Truncated, Error: null | { Code, Message, Hint } }
// This is the last line of defence: whatever Orchestrator returns, a field the request
// did not select never leaves the tool, nor does a key whose name looks like a secret, at any depth, and every string
// value is defanged (tools/defang.js) so no link or image in it can render.
/* @defang */
const SPEC = __SPEC__;
const MAX_CHARS = __MAX_OUTPUT_CHARS__;

// Key names that look like a secret. "pass" counts unless the letters right after it make a word such
// as passive, passed, passing, passage, passenger or passport; pin and sas count only as a whole name or a suffix.
const SECRET_KEY = new RegExp([
  "password", "passwd", "passphrase", "pass(?!(?:iv|ed|ing|age|enger|port))", "pwd",
  "secret", "licensekey", "token", "api[-_]?key", "private[-_]?key", "access[-_]?key",
  "credential", "conn(?:ection)?[-_]?str(?:ing)?", "authorization", "^auth$", "auth[-_]?(?:header|key|code)",
  "cookie", "bearer", "signature", "^pin$", "[-_]pin$", "^sas$", "sas[-_]?(?:token|key|url|uri)",
].join("|"), "i");
// Never returned by any tool; the two credential-store names do not match SECRET_KEY.
const NEVER_KEYS = ["clientsecret", "licensekey", "password", "credentialpassword", "credentialusername",
  "secretvalue", "credentialstoreid", "credentialtype", "secret", "adminpassword"];
const JSON_FIELDS = SPEC.jsonStringFields || [];
// Opt-in fields that hold objects (queue item SpecificContent, Output and
// ProcessingException), or the same object as one JSON string: their string values are
// often serialised JSON, so text that looks like JSON is parsed and cleaned too, the
// same way as JSON_FIELDS.
const OPT_IN = SPEC.optIn || [];
// Connection-string, credential and secret assets can hold passwords in their value,
// so only Text, Integer and Bool assets keep their value fields.
const ASSET_VALUE_FIELDS = SPEC.endpoint === "/odata/Assets"
  ? ["StringValue", "Value", "JsonValue", "IntValue", "BoolValue"] : [];
const SAFE_ASSET_TYPES = ["Text", "Integer", "Bool", "Boolean"];
const MAX_MESSAGE = 1000;

const own = function (obj, key) {
  return obj !== null && typeof obj === "object" && Object.keys(obj).indexOf(key) !== -1;
};
const isObject = function (v) { return v !== null && typeof v === "object" && !Array.isArray(v); };
const dropKey = function (key) {
  return key === "__proto__" || key.indexOf("@odata.") !== -1 || SECRET_KEY.test(key) ||
    NEVER_KEYS.indexOf(key.toLowerCase()) !== -1;
};
// Inside a JSON string field, strings that look like JSON are parsed and cleaned too,
// to this many levels; past it, or when such text does not parse, text that names a
// secret is replaced rather than returned.
const MAX_JSON_DEPTH = 5;
const UNPARSABLE = "[redacted: unparsable]";
const parseJson = function (text) {
  try { return { ok: true, value: JSON.parse(text) }; } catch (e) { return { ok: false, value: undefined }; }
};
const guardText = function (text) { return SECRET_KEY.test(text) ? UNPARSABLE : text; };
// A redacted deep copy: secret-named, never-returned and @odata.* keys removed at every depth.
// depth is null outside JSON string fields and object opt-in fields (strings are left
// alone) and counts the levels of parsed JSON text inside them.
const clean = function (value, depth) {
  if (typeof value === "string") {
    if (depth === null || !/^\s*[{[]/.test(value)) return value;
    if (depth >= MAX_JSON_DEPTH) return guardText(value);
    const nested = parseJson(value);
    return nested.ok ? clean(nested.value, depth + 1) : guardText(value);
  }
  if (Array.isArray(value)) return value.map(function (v) { return clean(v, depth); });
  if (!isObject(value)) return value;
  const out = {};
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i++) {
    if (!dropKey(keys[i])) out[keys[i]] = clean(value[keys[i]], depth);
  }
  return out;
};
// A JSON string field: parsed so the keys inside it are redacted too. Text that does
// not parse, or parses to a plain value, stays as it is unless it names a secret.
const cleanJsonField = function (text) {
  const json = parseJson(text);
  if (!json.ok) return guardText(text);
  if (json.value !== null && typeof json.value === "object") return clean(json.value, 1);
  return typeof json.value === "string" ? guardText(text) : text;
};
// A row keeps only the fields the request selected ($select), so a field Orchestrator returns
// anyway, such as an asset's per-robot values or an expanded object, never leaves the tool.
const shapeRow = function (row, selected) {
  if (!isObject(row)) return clean(row, null);
  const out = {};
  const keys = Object.keys(row);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (dropKey(key) || (selected.length && selected.indexOf(key) === -1)) continue;
    const value = row[key];
    if (JSON_FIELDS.indexOf(key) !== -1 && typeof value === "string") out[key] = cleanJsonField(value);
    else if (OPT_IN.indexOf(key) !== -1 && ((value !== null && typeof value === "object") || typeof value === "string")) out[key] = clean(value, 0);
    else out[key] = clean(value, null);
  }
  if (ASSET_VALUE_FIELDS.length && SAFE_ASSET_TYPES.indexOf(out.ValueType) === -1) {
    for (let i = 0; i < ASSET_VALUE_FIELDS.length; i++) delete out[ASSET_VALUE_FIELDS[i]];
  }
  return out;
};

const toInt = function (v, fallback) {
  const n = typeof v === "number" ? v : (typeof v === "string" && /^\s*\d{1,15}\s*$/.test(v) ? Number(v) : NaN);
  return Number.isSafeInteger(n) && n >= 0 ? n : fallback;
};
const text = function (v) {
  const s = typeof v === "string" ? v.trim() : "";
  return s.length > MAX_MESSAGE ? s.slice(0, MAX_MESSAGE) + "..." : s;
};
const output = function (ok, items, count, nextSkip, truncated, error) {
  return { Ok: ok, Items: items, Count: count, NextSkip: nextSkip, Truncated: truncated, Error: error };
};
const failure = function (code, message, hint) {
  return output(false, [], null, null, false, { Code: code, Message: defang(message), Hint: defang(hint || "") });
};
const FOLDER_MESSAGE = /folder does not exist|access to the folder|folder is required/i;
const upstreamHint = function (status, message) {
  if ((status === 400 || status === 403 || status === 404) && FOLDER_MESSAGE.test(message)) {
    return "The robot account cannot see this folder, or the FolderId is wrong. Get the folder ids from Get_Folders.";
  }
  if (status === 400) return "Orchestrator refused the request. Check field names and enum values against the tool description, then try again.";
  if (status === 401) return "The connection to Orchestrator was not accepted. Report it; retrying will not help.";
  if (status === 403) return "The tool's robot account lacks a permission or folder access on this object. Report it; retrying will not help.";
  if (status === 404) return "The record or folder was not found. Check the Id and FolderId.";
  if (status === 429) return "Orchestrator is rate limiting requests. Wait a minute and try again later.";
  if (status >= 500) return "Orchestrator had a server error. Try again later; report it if it persists.";
  return "The request to Orchestrator did not complete. Try again later; report it if it persists.";
};
const upstream = function (statusRaw, message, errorCode) {
  const status = toInt(statusRaw, 0);
  const code = status > 0 ? "UPSTREAM_" + status : "UPSTREAM_ERROR";
  let msg = text(message);
  if (/^<(!doctype|html)/i.test(msg)) msg = "";
  if (!msg) msg = status > 0 ? "Orchestrator returned HTTP " + status + "." : "The request to Orchestrator failed.";
  if (errorCode !== undefined && errorCode !== null && errorCode !== "" && errorCode !== 0) {
    msg += " (Orchestrator error code " + text(String(errorCode)) + ")";
  }
  return failure(code, msg, upstreamHint(status, msg));
};
const unexpected = function () {
  return failure("UPSTREAM_UNEXPECTED", "Orchestrator answered with content that is not an OData result.",
    "Try again later; report it if it persists.");
};

// Keep as many rows as fit under MAX_CHARS. Each row is serialised once; the
// envelope around the rows is small and is measured for each candidate count.
const fit = function (items, count, skip, isList, top) {
  const n = items.length;
  const sizes = new Array(n);
  for (let i = 0; i < n; i++) sizes[i] = JSON.stringify(items[i]).length;
  const nextFor = function (kept, truncated) {
    if (!isList) return null;
    if (truncated) return skip + kept;
    // An empty page has nothing after it to point at, whatever Count says.
    if (kept === 0) return null;
    if (count !== null) return skip + kept < count ? skip + kept : null;
    return kept === top ? skip + kept : null;
  };
  const total = function (kept, sum, truncated) {
    const envelope = JSON.stringify(output(true, [], count, nextFor(kept, truncated), truncated, null)).length;
    return envelope + sum + (kept > 1 ? kept - 1 : 0);
  };
  let sum = 0;
  for (let i = 0; i < n; i++) sum += sizes[i];
  if (total(n, sum, false) <= MAX_CHARS) return output(true, items, count, nextFor(n, false), false, null);
  let kept = n;
  while (kept > 0) {
    kept--;
    sum -= sizes[kept];
    if (total(kept, sum, true) <= MAX_CHARS) break;
  }
  if (kept > 0) return output(true, items.slice(0, kept), count, nextFor(kept, true), true, null);
  const first = isObject(items[0]) ? items[0] : {};
  const large = (SPEC.optIn || []).filter(function (f) { return own(first, f); });
  return output(false, [], count, isList ? skip : null, true, {
    Code: "ROW_TOO_LARGE",
    Message: "The " + (isList ? "first row" : "record") + " is larger than the output limit of " + MAX_CHARS + " characters.",
    Hint: "Use Select to pick fewer fields" + (large.length ? ", leaving out large ones such as " + large.join(", ") : "") + "." +
      (isList ? " To step past this row, pass Skip " + (skip + 1) + "." : ""),
  });
};

const run = function () {
  const outputs = typeof $context !== "undefined" && $context && isObject($context.outputs) ? $context.outputs : {};
  const validate = outputs.Validate;
  if (!isObject(validate) || validate.ready !== true) {
    const e = isObject(validate) && isObject(validate.error) ? validate.error : null;
    if (e && typeof e.code === "string") return failure(e.code, String(e.message || ""), String(e.hint || ""));
    return failure("INTERNAL_ERROR", "The request check did not produce a result.", "Report it; retrying will not help.");
  }
  if (isObject(outputs.Record_Error)) {
    const err = outputs.Record_Error;
    return upstream(err.statusCode, err.message, err.errorCode);
  }
  const get = outputs.Orchestrator_GET;
  if (!isObject(get)) return upstream(0, "", null);
  const status = get.statusCode === undefined || get.statusCode === null ? 200 : toInt(get.statusCode, 0);
  let content = get.content;
  if (status < 200 || status > 299) {
    // The error body can arrive as JSON text; read Orchestrator's message from it too.
    let body = content;
    if (typeof body === "string") { const parsed = parseJson(body); body = parsed.ok ? parsed.value : body; }
    return upstream(status, isObject(body) ? body.message : "", isObject(body) ? body.errorCode : null);
  }
  if (typeof content === "string") {
    try { content = JSON.parse(content); } catch (e) { return unexpected(); }
  }
  if (!isObject(content)) return unexpected();

  const query = isObject(validate.query) ? validate.query : {};
  const isList = !/\)$/.test(String(validate.endpoint || ""));
  if (isList && !Array.isArray(content.value)) return unexpected();
  const skip = toInt(query.$skip, 0);
  const top = toInt(query.$top, null);
  const rows = isList ? content.value : [content];
  const count = isList ? toInt(content["@odata.count"], null) : 1;
  const selected = String(query.$select || "").split(",").map(function (f) { return f.trim(); }).filter(Boolean);
  return fit(rows.map(function (row) { return shapeRow(row, selected); }).map(defang), count, skip, isList, top);
};

try {
  return run();
} catch (e) {
  return failure("INTERNAL_ERROR", "The tool could not shape Orchestrator's answer.", "Report it; retrying will not help.");
}
