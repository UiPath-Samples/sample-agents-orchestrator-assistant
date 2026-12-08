/* @defang */
// Builds the tool output from the two GETs. Never throws.
// Inputs, from $context.outputs:
//   Validate_Input       { ready: true, folderId } or { ready: false, error }
//   Current_User_GET     { statusCode, content }   GetCurrentUser
//   Current_User_Error   { statusCode, message, errorCode }   only when that call threw
//   Web_Settings_GET     { statusCode, content }   GetWebSettings
//   Web_Settings_Error   { statusCode, message, errorCode }   only when that call threw
// Output: { Ok, RobotAccount, OrchestratorUrl, Links, Permissions, Error }.
// Only Id, UserName and TenantId are read from the current user. The links are built from the
// validated MonitoringUrl, whole-number ids and fixed paths only, so they are trusted and
// are not defanged; every other string is.
const MAX_MESSAGE = 1000;
// The README's setup step 3: what each tool needs, and at which scope.
const PERMISSIONS = [
  { Tool: "Get_Folders", Permission: "Units.View", Scope: "Tenant" },
  { Tool: "Get_Folders", Permission: "SubFolders.View", Scope: "Folder" },
  { Tool: "Get_Folders", Permission: "Assignment to each folder to list", Scope: "Folder" },
  { Tool: "Get_Processes", Permission: "Processes.View", Scope: "Folder" },
  { Tool: "Get_Packages", Permission: "Packages.View", Scope: "Tenant" },
  { Tool: "Get_Jobs", Permission: "Jobs.View", Scope: "Folder" },
  { Tool: "Get_Job_Logs", Permission: "Logs.View", Scope: "Folder" },
  { Tool: "Get_Triggers", Permission: "Schedules.View", Scope: "Folder" },
  { Tool: "Get_Queues", Permission: "Queues.View", Scope: "Folder" },
  { Tool: "Get_Queue_Items", Permission: "Transactions.View", Scope: "Folder" },
  { Tool: "Get_Assets", Permission: "Assets.View", Scope: "Folder" },
  { Tool: "Get_Machines", Permission: "Machines.View", Scope: "Tenant" },
  { Tool: "Get_Robots", Permission: "Robots.View", Scope: "Tenant" },
  { Tool: "Get_Sessions", Permission: "Robots.View", Scope: "Tenant" },
  { Tool: "Get_Storage_Buckets", Permission: "Buckets.View", Scope: "Folder" },
  { Tool: "All tools", Permission: "Connections.View", Scope: "Folder" },
  { Tool: "All tools", Permission: "Jobs.Create", Scope: "Deployment folder only" },
  { Tool: "SearchDocumentation", Permission: "MCPServers.View", Scope: "Deployment folder only" }
];
// https://<host>[:port]/<org>/<tenant>/orchestrator_[/], and URL-safe characters only, so a
// link can sit in a code span and in a browser address bar as it is.
const MONITORING_URL = /^https:\/\/[a-z0-9.-]+(:\d+)?\/[^/?#\s]+\/[^/?#\s]+\/orchestrator_\/?$/i;
const URL_SAFE = /^[A-Za-z0-9._~%:\/-]+$/;

const isObject = function (v) { return v !== null && typeof v === "object" && !Array.isArray(v); };
const parseJson = function (text) {
  try { return { ok: true, value: JSON.parse(text) }; } catch (e) { return { ok: false, value: undefined }; }
};
const toInt = function (v, fallback) {
  const n = typeof v === "number" ? v : (typeof v === "string" && /^\s*\d{1,15}\s*$/.test(v) ? Number(v) : NaN);
  return Number.isSafeInteger(n) && n >= 0 ? n : fallback;
};
const text = function (v) {
  const s = typeof v === "string" ? v.trim() : "";
  return s.length > MAX_MESSAGE ? s.slice(0, MAX_MESSAGE) + "..." : s;
};
const output = function (ok, robot, base, links, error) {
  return { Ok: ok, RobotAccount: robot, OrchestratorUrl: base, Links: links, Permissions: defang(PERMISSIONS), Error: error };
};
const failure = function (code, message, hint, robot) {
  return output(false, robot || null, null, null, { Code: code, Message: defang(message), Hint: defang(hint || "") });
};
// The same upstream error shape and hints as the Get tools (tools/shape.js).
const upstreamHint = function (status) {
  if (status === 400) return "Orchestrator refused the request. Report it; retrying will not help.";
  if (status === 401) return "The connection to Orchestrator was not accepted. Report it; retrying will not help.";
  if (status === 403) return "The tool's robot account lacks a permission to read its own user or the tenant's web settings. Report it; retrying will not help.";
  if (status === 404) return "Orchestrator did not find the endpoint. Report it; retrying will not help.";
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
  return failure(code, msg, upstreamHint(status));
};
const unexpected = function (what) {
  return failure("UPSTREAM_UNEXPECTED", "Orchestrator answered " + what + " with content this tool cannot read.",
    "Try again later; report it if it persists.");
};
// One GET's JSON object, or { error: <tool output> }.
const read = function (get, thrown, what) {
  if (isObject(thrown)) return { error: upstream(thrown.statusCode, thrown.message, thrown.errorCode) };
  if (!isObject(get)) return { error: upstream(0, "", null) };
  const status = get.statusCode === undefined || get.statusCode === null ? 200 : toInt(get.statusCode, 0);
  let content = get.content;
  if (typeof content === "string") { const parsed = parseJson(content); content = parsed.ok ? parsed.value : content; }
  if (status < 200 || status > 299) {
    return { error: upstream(status, isObject(content) ? content.message : "", isObject(content) ? content.errorCode : null) };
  }
  return isObject(content) ? { value: content } : { error: unexpected(what) };
};
// MonitoringUrl from { Keys: [...], Values: [...] } or { value: [{ Name, Value }] }.
const monitoringUrl = function (settings) {
  if (Array.isArray(settings.Keys) && Array.isArray(settings.Values)) {
    const i = settings.Keys.indexOf("MonitoringUrl");
    if (i !== -1) return settings.Values[i];
  }
  if (Array.isArray(settings.value)) {
    for (let i = 0; i < settings.value.length; i++) {
      const row = settings.value[i];
      if (isObject(row) && row.Name === "MonitoringUrl") return row.Value;
    }
  }
  return undefined;
};

const run = function () {
  const outputs = typeof $context !== "undefined" && $context && isObject($context.outputs) ? $context.outputs : {};
  const validate = outputs.Validate_Input;
  if (!isObject(validate) || validate.ready !== true) {
    const e = isObject(validate) && isObject(validate.error) ? validate.error : null;
    if (e && typeof e.code === "string") return failure(e.code, String(e.message || ""), String(e.hint || ""));
    return failure("INTERNAL_ERROR", "The request check did not produce a result.", "Report it; retrying will not help.");
  }
  const folderId = validate.folderId === null || validate.folderId === undefined ? null : toInt(validate.folderId, null);

  const user = read(outputs.Current_User_GET, outputs.Current_User_Error, "GetCurrentUser");
  if (user.error) return user.error;
  const id = toInt(user.value.Id, null);
  const tenantId = toInt(user.value.TenantId, null);
  if (!(id >= 1) || !(tenantId >= 1)) return unexpected("GetCurrentUser");
  const robot = { Id: id, UserName: defang(text(user.value.UserName)) };

  const settings = read(outputs.Web_Settings_GET, outputs.Web_Settings_Error, "GetWebSettings");
  if (settings.error) return settings.error;
  const raw = monitoringUrl(settings.value);
  const url = typeof raw === "string" ? raw.trim() : "";
  if (!MONITORING_URL.test(url) || !URL_SAFE.test(url)) {
    return failure("NO_ORCHESTRATOR_URL", "Orchestrator did not give a usable address for its own pages.",
      "Give no links. Name the pages instead: in Orchestrator, Tenant > Folders (open the folder, then its access settings) for Folder-scope permissions and folder assignment, and Tenant > Manage Access for Tenant-scope roles. Name the robot account and the permission.",
      robot);
  }
  const at = url.indexOf("/", "https://".length);
  const base = url.slice(0, at).toLowerCase() + url.slice(at).replace(/\/+$/, "") + "/";
  const tid = "?tid=" + tenantId;
  const links = {
    Folders: base + "folders" + tid,
    Roles: base + "manage-access/roles" + tid,
    TenantAccess: base + "manage-access/assign-roles/" + id + "/edit-robot-account" + tid
  };
  if (folderId !== null) {
    links.FolderAccess = base + "folder/users" + tid + "&fid=" + folderId;
    links.AddToFolder = base + "folder/users/assign" + tid + "&fid=" + folderId;
  }
  return output(true, robot, base, links, null);
};

try {
  return run();
} catch (e) {
  return failure("INTERNAL_ERROR", "The tool could not build the access links.", "Report it; retrying will not help.");
}
