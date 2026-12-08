// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const state = untyped($context.outputs?.["Trigger_State"] ?? $context.outputs?.["Initialize_Trigger_Scan"] ?? {});
  const source = untyped($context.outputs?.["Schedule_Folders_Response"] ?? {});
  const statusCode = Number(source?.statusCode ?? 0) || 0;
  const folders = state.folders ?? [];
  const folder = folders[state.folderIndex ?? 0] ?? { id: 0, path: "" };
  const parse = value => typeof value === "object" && value !== null ? value : (() => {
    try { return JSON.parse(String(value)); } catch { return {}; }
  })();
  const content = parse(source?.content);
  const rows = Array.isArray(content?.value) ? content.value : [];

  // HTTP 429: wait and retry the same page once; a second 429 ends the schedule sweep.
  if (statusCode === 429 && !state.paging?.scheduleRetry) {
    return { ...state, paging: { ...(state.paging ?? {}), scheduleRetry: true, retries: (state.paging?.retries ?? 0) + 1, scheduleLast: 0 } };
  }
  if (statusCode === 429) {
    return {
      ...state,
      errors: [...(state.errors ?? []), { phase: "schedules", folder: folder.path, folderId: folder.id, statusCode,
        code: "RATE_LIMITED", message: "Folder scan returned status 429 again after one retry." }],
      paging: { ...(state.paging ?? {}), scheduleRetry: false, scheduleLast: 0 },
      phases: { ...(state.phases ?? {}), schedulesDone: true },
      ceiling: state.ceiling || "rate_limited"
    };
  }
  // A single folder we cannot read is recorded and skipped; it must not abort the
  // whole estate scan, only reduce reported coverage.
  if (statusCode < 200 || statusCode >= 300) {
    return {
      ...state,
      errors: [...(state.errors ?? []), { phase: "schedules", folder: folder.path, folderId: folder.id, statusCode,
        code: "SCHEDULES_FOLDER_FAILED", message: "Folder scan returned status " + statusCode + "." }],
      paging: { ...(state.paging ?? {}), scheduleRetry: false, scheduleLast: 0, folderFailed: true }
    };
  }

  const schedules = [...(state.schedules ?? []), ...rows.map(row => ({
    id: row?.Id,
    name: String(row?.Name ?? ""),
    enabled: row?.Enabled === true,
    releaseName: String(row?.ReleaseName ?? ""),
    cron: String(row?.StartProcessCron ?? ""),
    cronSummary: String(row?.StartProcessCronSummary ?? ""),
    nextOccurrence: String(row?.StartProcessNextOccurrence ?? ""),
    timeZone: String(row?.TimeZoneId ?? ""),
    stopDate: String(row?.StopProcessDate ?? ""),
    failureThreshold: Number(row?.ConsecutiveJobFailuresThreshold ?? 0) || 0,
    queue: String(row?.QueueDefinitionName ?? ""),
    folder: folder.path
  }))];
  // The folder counts as swept on its last page (a page shorter than 1000 rows).
  const lastPage = rows.length < 1000;
  return {
    ...state,
    schedules,
    foldersSwept: (state.foldersSwept ?? 0) + (lastPage ? 1 : 0),
    paging: { ...(state.paging ?? {}), scheduleRetry: false, scheduleLast: rows.length }
  };
