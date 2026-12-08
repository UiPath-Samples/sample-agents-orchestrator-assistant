// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const state = untyped($context.outputs?.["Trigger_State"] ?? $context.outputs?.["Initialize_Trigger_Scan"] ?? {});
  const config = state.config ?? {};
  const paging = state.paging ?? {};
  if (state.phases?.foldersDone) return state;
  const pages = (paging.folderPages ?? 0) + 1;
  const last = paging.folderLast ?? 0;
  const total = (state.folders ?? []).length;
  const elapsed = (Date.now() - (state.startedAtMs ?? Date.now())) / 1000;
  let done = last < (config.pageSize ?? 200);
  let ceiling = state.ceiling || "";
  if (!done && pages >= (config.maxPages ?? 50)) { done = true; ceiling = ceiling || "max_pages"; }
  if (!done && total >= (config.maxFolders ?? 200)) { done = true; ceiling = ceiling || "max_folders"; }
  if (!done && elapsed >= (config.maxRuntimeSeconds ?? 300)) { done = true; ceiling = ceiling || "max_runtime"; }
  return {
    ...state,
    ceiling,
    paging: { ...paging, folderPages: pages, folderSkip: (paging.folderSkip ?? 0) + last },
    phases: { ...(state.phases ?? {}), foldersDone: done }
  };
