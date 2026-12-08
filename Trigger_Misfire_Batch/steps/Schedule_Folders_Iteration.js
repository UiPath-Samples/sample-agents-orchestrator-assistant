// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const state = untyped($context.outputs?.["Trigger_State"] ?? $context.outputs?.["Initialize_Trigger_Scan"] ?? {});
  const config = state.config ?? {};
  if (state.phases?.schedulesDone) return state;
  // Matches the Wait_Schedule_Folders_Retry task in Workflow.json.
  const RETRY_WAIT_SECONDS = 30;
  const SCHEDULE_PAGE = 1000;
  const paging = state.paging ?? {};
  const elapsed = (Date.now() - (state.startedAtMs ?? Date.now())) / 1000;
  let ceiling = state.ceiling || "";

  // A rate-limited request is retried once, after the wait, on the same folder and page;
  // when the wait would cross the runtime ceiling, the schedule sweep stops instead.
  if (paging.scheduleRetry) {
    if (elapsed + RETRY_WAIT_SECONDS < (config.maxRuntimeSeconds ?? 300)) return state;
    const folder = (state.folders ?? [])[state.folderIndex ?? 0] ?? { id: 0, path: "" };
    return {
      ...state,
      errors: [...(state.errors ?? []), { phase: "schedules", folder: folder.path, folderId: folder.id, statusCode: 429, code: "RATE_LIMITED",
        message: "Orchestrator rate limited the folder's triggers and the retry would cross the runtime ceiling." }],
      ceiling: ceiling || "rate_limited",
      paging: { ...paging, scheduleRetry: false },
      phases: { ...(state.phases ?? {}), schedulesDone: true }
    };
  }

  // A full page means the folder may have more triggers: read its next page before moving on.
  const schedulePages = (paging.schedulePages ?? 0) + 1;
  const morePages = !paging.folderFailed && (paging.scheduleLast ?? 0) >= SCHEDULE_PAGE;
  if (morePages && schedulePages >= (config.maxPages ?? 50)) ceiling = ceiling || "max_pages";
  const stayOnFolder = morePages && schedulePages < (config.maxPages ?? 50);
  const index = stayOnFolder ? (state.folderIndex ?? 0) : (state.folderIndex ?? 0) + 1;
  const nextPaging = stayOnFolder
    ? { ...paging, schedulePages, scheduleSkip: (paging.scheduleSkip ?? 0) + (paging.scheduleLast ?? 0), scheduleLast: 0, folderFailed: false }
    : { ...paging, schedulePages: 0, scheduleSkip: 0, scheduleLast: 0, folderFailed: false };
  let done = index >= (state.folders ?? []).length;
  if (!done && elapsed >= (config.maxRuntimeSeconds ?? 300)) { done = true; ceiling = ceiling || "max_runtime"; }
  return { ...state, ceiling, folderIndex: index, paging: nextPaging, phases: { ...(state.phases ?? {}), schedulesDone: done } };
