// Studio Web types each step's output from the step that wrote it; reading it
  // through this keeps those inferred types from flagging the property reads below.
  const untyped = function (value) { return value; };
  const state = untyped($context.outputs?.["Queue_State"] ?? $context.outputs?.["Initialize_Queue_Scan"] ?? {});
  const error = untyped($workflowError) ?? {};
  const text = value => value === undefined || value === null ? "" : String(value);
  const queue = (state.queues ?? [])[state.queueIndex ?? 0] ?? { name: "", folder: "" };
  const statusCode = [error?.data?.cause?.statusCode, error?.data?.cause?.code, error?.status]
    .map(candidate => Number(candidate))
    .find(candidate => Number.isInteger(candidate) && candidate >= 0 && candidate <= 599) ?? 0;
  // The catch binding is ProblemDetails-shaped: title and detail, no message.
  const message = text(error?.title || error?.detail || error?.message)
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").slice(0, 300) || "A queue scan request failed.";
  const entry = { phase: "Queue_Items", queue: queue.name, folder: queue.folder, statusCode, code: "QUEUE_SCAN_PAGE_FAILED", message };
  // HTTP 429: wait and retry the same page once (the workflow waits before the retry).
  if (statusCode === 429 && !state.paging?.itemRetry) {
    return { ...state, paging: { ...(state.paging ?? {}), itemRetry: true, retries: (state.paging?.retries ?? 0) + 1, itemLast: 0 } };
  }
  // A queue whose folder we cannot read (403, 404) is recorded and skipped: it reduces
  // coverage, it does not end the sweep. An authentication failure, or a second 429 after
  // the retry, ends it, since every further request would fail the same way.
  if (statusCode === 401 || statusCode === 429) {
    const limited = statusCode === 429;
    return {
      ...state,
      errors: [...(state.errors ?? []), limited ? { ...entry, code: "RATE_LIMITED", message: "Rate limited again after one retry: " + entry.message } : entry],
      paging: { ...(state.paging ?? {}), itemRetry: false },
      phases: { ...(state.phases ?? {}), queuesDone: true, itemsDone: true },
      ceiling: state.ceiling || (limited ? "rate_limited" : "page_error")
    };
  }
  return {
    ...state,
    errors: [...(state.errors ?? []), entry],
    queueFailed: true,
    paging: { ...(state.paging ?? {}), itemRetry: false, itemLast: 0 }
  };
