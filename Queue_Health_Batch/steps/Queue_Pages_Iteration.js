// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const state = untyped($context.outputs?.["Queue_State"] ?? $context.outputs?.["Initialize_Queue_Scan"] ?? {});
  const config = state.config ?? {};
  const paging = state.paging ?? {};
  if (state.phases?.queuesDone) return state;
  // Matches the Wait_Queue_Pages_Retry task in Workflow.json.
  const RETRY_WAIT_SECONDS = 30;
  // A rate-limited page is retried once, after the wait, without advancing; when the
  // wait would cross the runtime ceiling, the scan stops instead.
  if (paging.queueRetry) {
    const waited = (Date.now() - (state.startedAtMs ?? Date.now())) / 1000 + RETRY_WAIT_SECONDS;
    if (waited < (config.maxRuntimeSeconds ?? 300)) return state;
    return {
      ...state,
      errors: [...(state.errors ?? []), { phase: "queues", statusCode: 429, code: "RATE_LIMITED",
        message: "Orchestrator rate limited the queue list and the retry would cross the runtime ceiling." }],
      ceiling: state.ceiling || "rate_limited",
      paging: { ...paging, queueRetry: false },
      phases: { ...(state.phases ?? {}), queuesDone: true, itemsDone: true }
    };
  }
  const pages = (paging.queuePages ?? 0) + 1;
  const last = paging.queueLast ?? 0;
  const elapsed = (Date.now() - (state.startedAtMs ?? Date.now())) / 1000;
  let done = last < (config.pageSize ?? 200);
  let ceiling = state.ceiling || "";
  if (!done && pages >= (config.maxPages ?? 50)) { done = true; ceiling = ceiling || "max_pages"; }
  if (!done && (state.queues ?? []).length >= (config.maxQueues ?? 200)) { done = true; ceiling = ceiling || "max_queues"; }
  if (!done && elapsed >= (config.maxRuntimeSeconds ?? 300)) { done = true; ceiling = ceiling || "max_runtime"; }
  return {
    ...state, ceiling,
    paging: { ...paging, queuePages: pages, queueSkip: (paging.queueSkip ?? 0) + last },
    phases: { ...(state.phases ?? {}), queuesDone: done }
  };
