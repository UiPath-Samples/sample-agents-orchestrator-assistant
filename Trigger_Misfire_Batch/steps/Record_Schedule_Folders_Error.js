// Studio Web types each step's output from the step that wrote it; reading it
  // through this keeps those inferred types from flagging the property reads below.
  const untyped = function (value) { return value; };
  const state = untyped($context.outputs?.["Trigger_State"] ?? $context.outputs?.["Initialize_Trigger_Scan"] ?? {});
  const error = untyped($workflowError) ?? {};
  const text = value => value === undefined || value === null ? "" : String(value);
  const folder = (state.folders ?? [])[state.folderIndex ?? 0] ?? { id: 0, path: "" };
  const statusCode = [error?.data?.cause?.statusCode, error?.data?.cause?.code, error?.status]
    .map(candidate => Number(candidate))
    .find(candidate => Number.isInteger(candidate) && candidate >= 0 && candidate <= 599) ?? 0;
  // The catch binding is ProblemDetails-shaped: title and detail, no message.
  const message = text(error?.title || error?.detail || error?.message)
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").slice(0, 300) || "A scan request failed.";
  const entry = { phase: "schedules", folder: folder.path, folderId: folder.id, statusCode, code: "SCHEDULES_FOLDER_FAILED", message };
  // A folder we cannot read (403, 404) is recorded and skipped: it reduces coverage, it
  // does not end the sweep, and the job history is still read. An authentication failure
  // ends the sweep, since every further request would fail the same way.
  if (statusCode === 401) {
    return {
      ...state,
      errors: [...(state.errors ?? []), entry],
      phases: { ...(state.phases ?? {}), foldersDone: true, schedulesDone: true, jobsDone: true },
      ceiling: state.ceiling || "page_error"
    };
  }
  // HTTP 429: wait and retry the same page once (the workflow waits before the retry); a
  // second 429 ends the schedule sweep, and the job history is still read.
  if (statusCode === 429 && !state.paging?.scheduleRetry) {
    return { ...state, paging: { ...(state.paging ?? {}), scheduleRetry: true, retries: (state.paging?.retries ?? 0) + 1, scheduleLast: 0 } };
  }
  if (statusCode === 429) {
    return {
      ...state,
      errors: [...(state.errors ?? []), { ...entry, code: "RATE_LIMITED", message: "Rate limited again after one retry: " + message }],
      paging: { ...(state.paging ?? {}), scheduleRetry: false, scheduleLast: 0 },
      phases: { ...(state.phases ?? {}), schedulesDone: true },
      ceiling: state.ceiling || "rate_limited"
    };
  }
  return { ...state, errors: [...(state.errors ?? []), entry], paging: { ...(state.paging ?? {}), scheduleRetry: false, scheduleLast: 0, folderFailed: true } };
