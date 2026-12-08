// Studio Web types each step's output from the step that wrote it; reading it
  // through this keeps those inferred types from flagging the property reads below.
  const untyped = function (value) { return value; };
  const state = untyped($context.outputs?.["Queue_State"] ?? $context.outputs?.["Initialize_Queue_Scan"] ?? {});
  const error = untyped($workflowError) ?? {};
  const text = value => value === undefined || value === null ? "" : String(value);
  const statusCode = [error?.data?.cause?.statusCode, error?.data?.cause?.code, error?.status]
    .map(candidate => Number(candidate))
    .find(candidate => Number.isInteger(candidate) && candidate >= 0 && candidate <= 599) ?? 0;
  // HTTP 429: wait and retry the same page once (the workflow waits before the retry).
  if (statusCode === 429 && !state.paging?.queueRetry) {
    return { ...state, paging: { ...(state.paging ?? {}), queueRetry: true, retries: (state.paging?.retries ?? 0) + 1, queueLast: 0 } };
  }
  const limited = statusCode === 429;
  return {
    ...state,
    errors: [...(state.errors ?? []), {
      phase: "Queue_Pages", statusCode, code: limited ? "RATE_LIMITED" : "QUEUE_SCAN_PAGE_FAILED",
      message: (limited ? "Rate limited again after one retry: " : "") +
        (text(error?.title || error?.detail || error?.message).replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").slice(0, 300) || "A queue scan request failed.")
    }],
    paging: { ...(state.paging ?? {}), queueRetry: false },
    phases: { ...(state.phases ?? {}), queuesDone: true, itemsDone: true },
    ceiling: state.ceiling || (limited ? "rate_limited" : "page_error")
  };
