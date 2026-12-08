// Validate step of one read-only Orchestrator Get tool. A function body: the
// generator replaces the spec placeholder with this tool's entry from
// spec/orchestrator-objects.json and the meta placeholder with its _meta block.
// Input is $workflow.input. Output is either
//   { ready: true, endpoint, headers, query }  - the only GET this tool may send
//   { ready: false, error: { code, message, hint }, endpoint: "", headers: {}, query: {} }
// Both shapes carry endpoint, headers and query, so Studio Web's checker can read
// them from the HTTP step's fields without a warning.
// Every field the agent names in Select, Filter or OrderBy must be on this
// tool's lists; anything else is refused before a request leaves the workflow.
const SPEC = __SPEC__;
const META = __META__;

const FOLDER_HEADER = "X-UIPATH-OrganizationUnitId";
const COMMON_INPUTS = ["FolderId", "Id", "Filter", "Select", "OrderBy", "Top", "Skip"];
const REQUIRED = SPEC.requiredInputs || [];
const REQUIRED_NAMES = REQUIRED.map(function (r) { return r.name; });
const ACCEPTED = COMMON_INPUTS.concat(REQUIRED_NAMES);
const FIELDS = SPEC.fields;
const FILTERABLE = SPEC.filterable;
const SORTABLE = SPEC.sortable;
const ENUMS = SPEC.enums || {};
const HINTS = SPEC.hints || {};
const MAX_TEXT = 4000;
const GUID = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;
const OPERATORS = ["and", "or", "not", "eq", "ne", "gt", "ge", "lt", "le", "add", "sub", "mul", "div", "mod",
  "true", "false", "null"];
const FUNCTIONS = ["contains", "startswith", "endswith", "tolower", "toupper", "trim", "length", "indexof",
  "substring", "concat", "year", "month", "day", "hour", "minute", "second", "date", "time", "now", "round",
  "floor", "ceiling"];

const own = function (obj, key) {
  return obj !== null && typeof obj === "object" && Object.keys(obj).indexOf(key) !== -1;
};
const has = function (list, value) { return list.indexOf(value) !== -1; };
const absent = function (v) {
  return v === undefined || v === null || (typeof v === "string" && v.trim() === "");
};
const fail = function (code, message, hint) {
  return { ready: false, error: { code: code, message: message, hint: hint || "" }, endpoint: "", headers: {}, query: {} };
};
// Whole numbers arrive as JSON numbers or as plain digit strings; nothing else counts.
const toInt = function (v) {
  if (typeof v === "number") return Number.isSafeInteger(v) ? v : NaN;
  if (typeof v === "string" && /^\s*-?\d{1,15}\s*$/.test(v)) return Number(v.trim());
  return NaN;
};
const findCase = function (list, name) {
  const lower = name.toLowerCase();
  return list.find(function (f) { return f.toLowerCase() === lower; });
};
// One line of advice for a field name the agent used that is not on `allowed`.
// A hint that names one of this tool's fields is a suggestion; any other hint is prose.
const fieldNote = function (name, allowed, verb) {
  if (own(HINTS, name)) {
    const h = String(HINTS[name]);
    if (!has(FIELDS, h)) return name + ": " + h;
    return has(allowed, h) ? name + ": use " + h : name + ": the field is " + h + ", which cannot be " + verb;
  }
  const ci = findCase(allowed, name);
  if (ci) return name + ": use " + ci + " (field names are case-sensitive)";
  if (has(FIELDS, name)) return name + ": cannot be " + verb + " on " + SPEC.name;
  return "";
};
const fieldHint = function (names, allowed, verb, label) {
  const notes = names.map(function (n) { return fieldNote(n, allowed, verb); }).filter(Boolean);
  return (notes.length ? notes.join("; ") + ". " : "") + label + ": " + allowed.join(", ") + ".";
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
const get = function (key) { return own(input, key) ? input[key] : undefined; };

// ---- inputs: only the accepted names, exactly as spelled ----
const keys = Object.keys(input);
for (let k = 0; k < keys.length; k++) {
  const key = keys[k];
  if (has(ACCEPTED, key) || absent(input[key])) continue;
  const bare = key.replace(/^\$/, "").toLowerCase();
  const near = ACCEPTED.find(function (a) { return a.toLowerCase() === bare; });
  const unsupported = (META.unsupportedOptions || []).indexOf("$" + bare) !== -1;
  let hint = "Accepted inputs: " + ACCEPTED.join(", ") + ".";
  if (near) hint = "Use " + near + " (input names are case-sensitive). " + hint;
  else if (unsupported) hint = "$" + bare + " is not supported: " + SPEC.name + " returns only its own fields and always counts rows itself. " + hint;
  return fail("UNKNOWN_INPUT", key + " is not an input of " + SPEC.name + ".", hint);
}

// ---- folder ----
const headers = {};
const folderRaw = get("FolderId");
if (SPEC.folder === "tenant") {
  if (!absent(folderRaw)) {
    return fail("INVALID_FOLDER", SPEC.name + " is tenant-wide and takes no FolderId.",
      "Drop FolderId." + (has(FILTERABLE, "ParentId") ? " To list the folders inside one folder, use Filter \"ParentId eq <folder Id>\"." : ""));
  }
} else if (absent(folderRaw)) {
  if (SPEC.folder === "required") {
    return fail("MISSING_FOLDER", SPEC.name + " reads one folder and needs FolderId.",
      "Pass the folder's numeric Id, read from Get_Folders.");
  }
} else {
  const folderId = toInt(folderRaw);
  if (!(folderId >= 1)) {
    return fail("INVALID_FOLDER", "FolderId must be a folder's numeric Id (a positive whole number).",
      "Read folder Ids with Get_Folders; folder names, paths and keys are not accepted.");
  }
  headers[FOLDER_HEADER] = String(folderId);
}

// ---- Select ----
let select = SPEC.defaultSelect.slice();
const selectRaw = get("Select");
if (!absent(selectRaw)) {
  if (typeof selectRaw !== "string" || selectRaw.length > MAX_TEXT) {
    return fail("INVALID_SELECT_FIELD", "Select must be a comma-separated list of field names.",
      "Fields: " + FIELDS.join(", ") + ".");
  }
  const chosen = [];
  const bad = [];
  const items = selectRaw.split(",");
  for (let s = 0; s < items.length; s++) {
    const name = items[s].trim();
    if (!name) continue;
    if (!has(FIELDS, name)) { if (!has(bad, name)) bad.push(name); } else if (!has(chosen, name)) chosen.push(name);
  }
  if (bad.length) {
    return fail("INVALID_SELECT_FIELD", "Select names fields that " + SPEC.name + " does not return: " + bad.join(", ") + ".",
      fieldHint(bad, FIELDS, "selected", "Fields"));
  }
  if (chosen.length) select = chosen;
}
// The shape step keeps an asset's value fields only when ValueType says the asset is
// Text, Integer or Bool, so a Select that names a value field also reads ValueType.
const ASSET_VALUE_FIELDS = SPEC.endpoint === "/odata/Assets"
  ? ["StringValue", "Value", "JsonValue", "IntValue", "BoolValue"] : [];
if (!has(select, "ValueType") && select.some(function (f) { return has(ASSET_VALUE_FIELDS, f); })) select.push("ValueType");

// ---- key read: one record, no list options ----
const idRaw = get("Id");
if (!absent(idRaw)) {
  // A tool with required inputs only lists records scoped by them; it has no key read.
  if (REQUIRED_NAMES.length) {
    return fail("UNKNOWN_INPUT", SPEC.name + " lists records for a " + REQUIRED_NAMES.join(" and ") + "; Id is not supported.",
      "Drop Id and pass " + REQUIRED_NAMES.join(", ") + "; narrow the list with Filter.");
  }
  const listOnly = ["Filter", "OrderBy", "Top", "Skip"].concat(REQUIRED_NAMES);
  for (let l = 0; l < listOnly.length; l++) {
    if (!absent(get(listOnly[l]))) {
      return fail("UNKNOWN_INPUT", listOnly[l] + " cannot be combined with Id.",
        "Id reads one record; drop " + listOnly[l] + ", or drop Id to list records.");
    }
  }
  let key = "";
  if (SPEC.keyType === "int") {
    const n = toInt(idRaw);
    if (n >= 1) key = String(n);
  } else if (SPEC.keyType === "guid") {
    if (typeof idRaw === "string" && GUID.test(idRaw.trim())) key = idRaw.trim();
  } else if (SPEC.keyType === "string") {
    const text = typeof idRaw === "string" ? idRaw.trim() : "";
    if (text.length >= 1 && text.length <= 256 && !/['()\/\\?#%&"\s]/.test(text) && !CONTROL.test(text)) {
      key = "'" + text + "'";
    }
  }
  if (!key) {
    const want = SPEC.keyType === "int" ? "a positive whole number"
      : SPEC.keyType === "guid" ? "a GUID" : "a non-empty identifier without quotes, brackets, slashes or spaces";
    return fail("INVALID_ID", "Id for " + SPEC.name + " must be " + want + ".",
      SPEC.keyType === "int" && has(FILTERABLE, "Key")
        ? "Use the numeric Id field; to find a record by its Key GUID, use Filter \"Key eq <guid>\"."
        : "Read the record's Id from a list call to " + SPEC.name + " first.");
  }
  return { ready: true, endpoint: SPEC.endpoint + "(" + key + ")", headers: headers, query: { $select: select.join(",") } };
}

// ---- required inputs become a fixed filter clause ----
const clauses = [];
for (let r = 0; r < REQUIRED.length; r++) {
  const req = REQUIRED[r];
  const value = get(req.name);
  let literal = null;
  if (!absent(value)) {
    if (req.type === "guid") {
      if (typeof value === "string" && GUID.test(value.trim())) literal = value.trim();
    } else if (req.type === "int") {
      const n = toInt(value);
      if (n >= 0) literal = String(n);
    } else if (typeof value === "string" && value.length <= MAX_TEXT && !CONTROL.test(value) && !/[%&#+]/.test(value)) {
      literal = "'" + value.replace(/'/g, "''") + "'";
    }
  }
  if (literal === null) {
    return fail("MISSING_INPUT", SPEC.name + " needs " + req.name + " (" + req.type + ").",
      req.type === "guid" ? req.name + " is a GUID such as 00000000-0000-0000-0000-000000000000, taken from a record's Key." : "Pass " + req.name + ".");
  }
  clauses.push(req.filter.split("{value}").join(literal));
}

// ---- Filter ----
const filterRaw = get("Filter");
let userFilter = "";
if (!absent(filterRaw)) {
  if (typeof filterRaw !== "string") {
    return fail("INVALID_FILTER_FIELD", "Filter must be an OData $filter string.",
      "Filterable fields: " + FILTERABLE.join(", ") + ".");
  }
  const text = filterRaw.trim();
  if (text.length > MAX_TEXT || CONTROL.test(text)) {
    return fail("INVALID_FILTER_LITERAL", "Filter is longer than " + MAX_TEXT + " characters or contains control characters.", "");
  }
  // Tokens: 'strings' (with '' escapes), bare GUIDs, timestamps, numbers, names, ( ) and commas.
  const tokens = [];
  let i = 0;
  while (i < text.length) {
    const c = text.charAt(i);
    if (c === " " || c === "\t" || c === "\r" || c === "\n") { i++; continue; }
    if (c === "'") {
      let j = i + 1;
      let value = "";
      let closed = false;
      while (j < text.length) {
        if (text.charAt(j) === "'") {
          if (text.charAt(j + 1) === "'") { value += "'"; j += 2; continue; }
          closed = true;
          break;
        }
        value += text.charAt(j);
        j++;
      }
      if (!closed) {
        return fail("INVALID_FILTER_LITERAL", "Filter has a string that is not closed.",
          "Strings use single quotes; write a quote inside a string as two quotes ('').");
      }
      // The HTTP step does not percent-encode query values (checked live): & splits the
      // query, + arrives as a space, and % and # change it too, so they are refused here.
      if (/[%&#+]/.test(value)) {
        return fail("INVALID_FILTER_LITERAL", "Filter strings cannot contain %, &, # or +.",
          "Use contains(Field,'text') on a shorter text without those characters.");
      }
      tokens.push({ t: "str", v: value });
      i = j + 1;
      continue;
    }
    if (c === "(" || c === ")" || c === ",") { tokens.push({ t: c }); i++; continue; }
    if (c === "/") {
      return fail("INVALID_FILTER_FIELD", "Filter uses a path with /; " + SPEC.name + " filters only on its own fields.",
        "Filterable fields: " + FILTERABLE.join(", ") + ".");
    }
    const rest = text.slice(i);
    const m = rest.match(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}(?![A-Za-z0-9_])/) ||
      rest.match(/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,7})?)?(?:Z|[+-]\d{2}:\d{2})?)?(?![A-Za-z0-9_:.])/) ||
      rest.match(/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?[dDfFmMlL]?(?![A-Za-z0-9_.])/);
    if (m) { tokens.push({ t: "lit" }); i += m[0].length; continue; }
    const name = rest.match(/^[A-Za-z_][A-Za-z0-9_]*/);
    if (name) {
      i += name[0].length;
      if (text.charAt(i) === "'") {
        const kind = name[0].toLowerCase();
        return fail("INVALID_FILTER_LITERAL", "Filter uses a typed literal (" + name[0] + "'...').",
          kind === "datetime" || kind === "datetimeoffset"
            ? "Write timestamps bare and UTC, for example CreationTime ge 2026-09-01T00:00:00Z."
            : kind === "guid" ? "Write GUIDs bare, for example Key eq 00000000-0000-0000-0000-000000000000."
              : "Use plain 'strings', numbers, true/false/null, bare GUIDs or bare UTC timestamps.");
      }
      tokens.push({ t: "id", v: name[0] });
      continue;
    }
    return fail("INVALID_FILTER_LITERAL", "Filter has an unexpected character: " + c,
      c === "\"" ? "Strings use single quotes, for example Name eq 'Invoices'."
        : "Use field names, comparison operators, functions such as contains(Field,'text'), and plain literals.");
  }

  const badFields = [];
  const badFunctions = [];
  let depth = 0;
  for (let k = 0; k < tokens.length; k++) {
    const tok = tokens[k];
    if (tok.t === "(") depth++;
    if (tok.t === ")") depth--;
    if (depth < 0) break;
    if (tok.t !== "id") continue;
    const lower = tok.v.toLowerCase();
    if (lower === "in") {
      return fail("INVALID_FILTER_LITERAL", "Filter uses the in operator, which Orchestrator does not support.",
        "Use (Field eq 'A' or Field eq 'B').");
    }
    if (has(OPERATORS, lower)) continue;
    const next = tokens[k + 1];
    if (next && next.t === "(") {
      if (!has(FUNCTIONS, lower) && !has(badFunctions, tok.v)) badFunctions.push(tok.v);
      continue;
    }
    if (!has(FILTERABLE, tok.v) && !has(badFields, tok.v)) badFields.push(tok.v);
  }
  if (badFunctions.length) {
    return fail("INVALID_FILTER_FIELD", "Filter calls functions that are not supported: " + badFunctions.join(", ") + ".",
      "Supported functions: " + FUNCTIONS.join(", ") + ".");
  }
  if (badFields.length) {
    return fail("INVALID_FILTER_FIELD", "Filter references fields that cannot be filtered on " + SPEC.name + ": " + badFields.join(", ") + ".",
      fieldHint(badFields, FILTERABLE, "filtered", "Filterable fields"));
  }
  if (depth !== 0) {
    return fail("INVALID_FILTER_LITERAL", "Filter has unbalanced parentheses.", "Close every ( with a matching ).");
  }

  // Enum fields compared with eq/ne against a value they can never hold.
  const badEnums = [];
  const isEq = function (tok) { return tok && tok.t === "id" && (tok.v.toLowerCase() === "eq" || tok.v.toLowerCase() === "ne"); };
  for (let k = 0; k + 2 < tokens.length; k++) {
    let field = null;
    let value = null;
    if (tokens[k].t === "id" && own(ENUMS, tokens[k].v) && isEq(tokens[k + 1]) && tokens[k + 2].t === "str") {
      field = tokens[k].v; value = tokens[k + 2].v;
    } else if (tokens[k].t === "str" && isEq(tokens[k + 1]) && tokens[k + 2].t === "id" && own(ENUMS, tokens[k + 2].v)) {
      field = tokens[k + 2].v; value = tokens[k].v;
    }
    if (field === null || has(ENUMS[field], value)) continue;
    const ci = findCase(ENUMS[field], value);
    badEnums.push(ci
      ? field + " '" + value + "': use '" + ci + "' (values are case-sensitive)"
      : field + " '" + value + "': valid values are " + ENUMS[field].join(", "));
  }
  if (badEnums.length) {
    return fail("INVALID_FILTER_ENUM", "Filter compares a field with a value it can never hold.", badEnums.join("; ") + ".");
  }
  userFilter = text;
}

// ---- OrderBy ----
let orderBy = "";
const orderRaw = get("OrderBy");
if (!absent(orderRaw)) {
  if (typeof orderRaw !== "string" || orderRaw.length > MAX_TEXT) {
    return fail("INVALID_ORDERBY_FIELD", "OrderBy must be a string such as \"Field desc\".",
      "Sortable fields: " + SORTABLE.join(", ") + ".");
  }
  const parts = [];
  const bad = [];
  const items = orderRaw.split(",");
  for (let o = 0; o < items.length; o++) {
    const item = items[o].trim();
    if (!item) continue;
    const words = item.split(/[ \t]+/);
    if (words.length > 2 || (words.length === 2 && !/^(asc|desc)$/i.test(words[1]))) {
      return fail("INVALID_ORDERBY_FIELD", "OrderBy item '" + item + "' is not 'Field', 'Field asc' or 'Field desc'.",
        "Sortable fields: " + SORTABLE.join(", ") + ".");
    }
    if (!has(SORTABLE, words[0])) { if (!has(bad, words[0])) bad.push(words[0]); continue; }
    parts.push(words[0] + (words.length === 2 ? " " + words[1].toLowerCase() : ""));
  }
  if (bad.length) {
    return fail("INVALID_ORDERBY_FIELD", "OrderBy names fields that cannot be sorted on " + SPEC.name + ": " + bad.join(", ") + ".",
      fieldHint(bad, SORTABLE, "sorted", "Sortable fields"));
  }
  orderBy = parts.join(",");
}

// ---- Top / Skip ----
const topMax = SPEC.topMax;
let top = Math.min(META.topDefault, topMax);
const topRaw = get("Top");
if (!absent(topRaw)) {
  top = toInt(topRaw);
  if (!(top >= 1 && top <= topMax)) {
    return fail("INVALID_TOP", "Top must be a whole number from 1 to " + topMax + " for " + SPEC.name + ".",
      "Ask for at most " + topMax + " rows and page with Skip (use NextSkip from the result).");
  }
}
let skip = 0;
const skipRaw = get("Skip");
if (!absent(skipRaw)) {
  skip = toInt(skipRaw);
  if (!(skip >= 0)) {
    return fail("INVALID_SKIP", "Skip must be a whole number, 0 or more.", "Use NextSkip from the previous result.");
  }
}

const query = { $select: select.join(","), $top: String(top), $count: "true" };
const filterParts = clauses.slice();
if (userFilter) filterParts.push(userFilter);
if (filterParts.length === 1) query.$filter = filterParts[0];
if (filterParts.length > 1) query.$filter = filterParts.map(function (p) { return "(" + p + ")"; }).join(" and ");
if (orderBy) query.$orderby = orderBy;
if (skip > 0) query.$skip = String(skip);
return { ready: true, endpoint: SPEC.endpoint, headers: headers, query: query };
