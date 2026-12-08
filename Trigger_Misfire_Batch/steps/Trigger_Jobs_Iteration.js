// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const state = untyped($context.outputs?.["Trigger_State"] ?? $context.outputs?.["Initialize_Trigger_Scan"] ?? {});
  const config = state.config ?? {};
  const paging = state.paging ?? {};
  if (state.phases?.jobsDone) return state;
  const pages = (paging.jobPages ?? 0) + 1;
  const last = paging.jobLast ?? 0;
  const elapsed = (Date.now() - (state.startedAtMs ?? Date.now())) / 1000;
  // A short page is the end of the job history in the window; any other stop leaves the
  // oldest jobs unread, and the report says from when the history was read.
  const complete = last < (config.pageSize ?? 200);
  let done = complete;
  let ceiling = state.ceiling || "";
  if (!done && pages >= (config.maxPages ?? 50)) { done = true; ceiling = ceiling || "max_pages"; }
  if (!done && elapsed >= (config.maxRuntimeSeconds ?? 300)) { done = true; ceiling = ceiling || "max_runtime"; }
  return {
    ...state,
    ceiling,
    paging: { ...paging, jobPages: pages, jobSkip: (paging.jobSkip ?? 0) + last },
    phases: { ...(state.phases ?? {}), jobsDone: done, jobsComplete: complete }
  };
