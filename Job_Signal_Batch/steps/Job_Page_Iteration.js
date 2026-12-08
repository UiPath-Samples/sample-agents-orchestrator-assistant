// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const state = untyped($context.outputs?.["Job_Signal_State"] ?? $context.outputs?.["Initialize_Job_Signal"] ?? {});
  // Matches the Wait_Job_Page_Retry task in Workflow.json.
  const RETRY_WAIT_SECONDS = 30;
  const config = state.config ?? {};
  const paging = state.paging ?? {};
  if (paging.done) return state;
  const elapsedNow = (Date.now() - (state.startedAtMs ?? Date.now())) / 1000;

  // A rate-limited page is retried once, after a 30-second wait, without advancing.
  // When that wait would cross the runtime ceiling, the scan stops instead.
  if (paging.retryPending) {
    if (elapsedNow + RETRY_WAIT_SECONDS >= (config.maxRuntimeSeconds ?? 300)) {
      return {
        ...state,
        errors: [...(state.errors ?? []), { page: paging.pages ?? 0, statusCode: 429, code: "RATE_LIMITED",
          message: "Orchestrator rate limited the Jobs page and the retry would cross the runtime ceiling." }],
        ceiling: state.ceiling || "rate_limited",
        paging: { ...paging, retryPending: false, done: true }
      };
    }
    return state;
  }

  const pages = (paging.pages ?? 0) + 1;
  const lastPageSize = paging.lastPageSize ?? 0;
  const scanned = state.counts?.scanned ?? 0;
  const elapsedSeconds = elapsedNow;

  let done = false;
  let ceiling = state.ceiling || "";
  if (lastPageSize < (config.pageSize ?? 200)) done = true;              // short page: end of data
  if (!done && pages >= (config.maxPages ?? 50)) { done = true; ceiling = ceiling || "max_pages"; }
  if (!done && scanned >= (config.maxJobs ?? 20000)) { done = true; ceiling = ceiling || "max_jobs"; }
  if (!done && elapsedSeconds >= (config.maxRuntimeSeconds ?? 300)) { done = true; ceiling = ceiling || "max_runtime"; }

  return {
    ...state,
    ceiling,
    paging: { ...paging, pages, skip: (paging.skip ?? 0) + lastPageSize, done }
  };
