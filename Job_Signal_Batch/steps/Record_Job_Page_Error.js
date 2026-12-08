// Studio Web types each step's output from the step that wrote it; reading it
  // through this keeps those inferred types from flagging the property reads below.
  const untyped = function (value) { return value; };
  const state = untyped($context.outputs?.["Job_Signal_State"] ?? $context.outputs?.["Initialize_Job_Signal"] ?? {});
  const error = untyped($workflowError) ?? {};
  const text = value => value === undefined || value === null ? "" : String(value);
  const statusCandidates = [error?.data?.cause?.statusCode, error?.data?.cause?.code, error?.status];
  const statusCode = statusCandidates
    .map(candidate => Number(candidate))
    .find(candidate => Number.isInteger(candidate) && candidate >= 0 && candidate <= 599) ?? 0;

  // HTTP 429: wait and retry the same page once (the workflow waits before the retry).
  if (statusCode === 429 && !state.paging?.retryPending) {
    return { ...state, paging: { ...(state.paging ?? {}), retryPending: true, retries: (state.paging?.retries ?? 0) + 1, lastPageSize: 0 } };
  }
  const limited = statusCode === 429;
  // A page failure, or a second 429, ends collection and is reported as partial
  // coverage rather than silently yielding a short, complete-looking result.
  return {
    ...state,
    errors: [...(state.errors ?? []), {
      page: state.paging?.pages ?? 0,
      statusCode,
      code: limited ? "RATE_LIMITED" : "JOBS_PAGE_FAILED",
      message: (limited ? "Rate limited again after one retry: " : "") +
        (text(error?.title || error?.detail || error?.message).replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").slice(0, 300) || "The Jobs page request failed.")
    }],
    paging: { ...(state.paging ?? {}), done: true, retryPending: false, lastPageSize: 0 },
    ceiling: state.ceiling || (limited ? "rate_limited" : "page_error")
  };
