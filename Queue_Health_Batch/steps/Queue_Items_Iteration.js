// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const state = untyped($context.outputs?.["Queue_State"] ?? $context.outputs?.["Initialize_Queue_Scan"] ?? {});
  const config = state.config ?? {};
  const paging = state.paging ?? {};
  if (state.phases?.itemsDone) return state;
  // Matches the Wait_Queue_Items_Retry task in Workflow.json.
  const RETRY_WAIT_SECONDS = 30;
  // A rate-limited page is retried once, after the wait, without advancing; when the
  // wait would cross the runtime ceiling, the sweep stops instead.
  if (paging.itemRetry) {
    const waited = (Date.now() - (state.startedAtMs ?? Date.now())) / 1000 + RETRY_WAIT_SECONDS;
    if (waited < (config.maxRuntimeSeconds ?? 300)) return state;
    const queue = (state.queues ?? [])[state.queueIndex ?? 0] ?? { name: "", folder: "" };
    return {
      ...state,
      errors: [...(state.errors ?? []), { phase: "items", queue: queue.name, folder: queue.folder, statusCode: 429, code: "RATE_LIMITED",
        message: "Orchestrator rate limited the queue items and the retry would cross the runtime ceiling." }],
      ceiling: state.ceiling || "rate_limited",
      paging: { ...paging, itemRetry: false },
      phases: { ...(state.phases ?? {}), itemsDone: true }
    };
  }

  const queues = state.queues ?? [];
  const pages = (paging.itemPages ?? 0) + 1;
  const last = paging.itemLast ?? 0;
  const elapsed = (Date.now() - (state.startedAtMs ?? Date.now())) / 1000;

  let ceiling = state.ceiling || "";
  let queueIndex = state.queueIndex ?? 0;
  let itemSkip = (paging.itemSkip ?? 0) + last;
  let queuesSwept = state.queuesSwept ?? 0;

  // A short page finishes the current queue and moves to the next; the sweep ends
  // only when every queue has been walked or a ceiling is reached.
  // A queue whose read failed moves on too, but does not count as swept.
  if (last < (config.itemPageSize ?? 100)) {
    queueIndex += 1;
    if (!state.queueFailed) queuesSwept += 1;
    itemSkip = 0;
  }

  let done = queueIndex >= queues.length;
  if (!done && pages >= (config.maxPages ?? 50)) { done = true; ceiling = ceiling || "max_pages"; }
  if (!done && (state.counts?.itemsScanned ?? 0) >= (config.maxItems ?? 20000)) { done = true; ceiling = ceiling || "max_items"; }
  if (!done && elapsed >= (config.maxRuntimeSeconds ?? 300)) { done = true; ceiling = ceiling || "max_runtime"; }

  return {
    ...state, ceiling, queueIndex, queuesSwept, queueFailed: false,
    paging: { ...paging, itemPages: pages, itemSkip },
    phases: { ...(state.phases ?? {}), itemsDone: done }
  };
