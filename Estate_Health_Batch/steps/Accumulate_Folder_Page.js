// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const prior = untyped($context.outputs?.["Batch_Folder_State"] ?? $context.outputs?.["Initialize_Batch"]);
  const response = untyped($context.outputs?.["batch_folder_http"] ?? {});
  const state = JSON.parse(JSON.stringify(prior));
  const addReason = code => { if (!state.partialReasons.includes(code)) state.partialReasons.push(code); };
  const status = Number(response?.statusCode ?? response?.code ?? response?.status ?? 0) || 0;
  const parse = value => {
    if (value && typeof value === "object") return value;
    try { return JSON.parse(String(value ?? "{}")); } catch { return {}; }
  };
  const content = parse(response?.content ?? response?.body ?? response?.rawStringBody);
  state.folders.pages += 1;
  if (status < 200 || status >= 300) {
    addReason("FOLDER_API_ERROR"); state.folders.done = true; return state;
  }
  const rows = Array.isArray(content?.value) ? content.value : [];
  const total = Number(content?.["@odata.count"] ?? content?.totalCount);
  if (Number.isFinite(total) && total >= 0) state.folders.totalCount = total;
  let progress = 0;
  for (const folder of rows) {
    if (state.folders.ids.length >= state.config.maxFolders) break;
    const rawId = folder?.Id ?? folder?.id;
    const numericId = Number(rawId);
    if (rawId === undefined || rawId === null || !Number.isFinite(numericId)) continue;
    if (state.folders.ids.includes(numericId)) continue;
    state.folders.ids.push(numericId);
    state.folders.names.push(String(folder?.FullyQualifiedName ?? folder?.fullyQualifiedName ?? "").slice(0, 320));
    progress += 1;
  }
  state.folders.skip += rows.length;
  if (state.folders.ids.length >= state.config.maxFolders) {
    if (state.folders.totalCount === null || state.folders.ids.length < state.folders.totalCount) addReason("MAX_FOLDERS_REACHED");
    state.folders.done = true;
  } else if (rows.length === 0) {
    state.folders.complete = true; state.folders.done = true;
  } else if (progress === 0) {
    addReason("FOLDER_NO_PROGRESS"); state.folders.done = true;
  }
  const elapsed = (Date.now() - state.startedAtMs) / 1000;
  if (!state.folders.done && state.folders.pages >= state.config.pageCeiling) {
    addReason("MAX_FOLDER_PAGES_REACHED"); state.folders.done = true;
  } else if (!state.folders.done && elapsed >= state.config.runtimeCeiling) {
    addReason("MAX_RUNTIME_REACHED"); state.folders.done = true;
  }
  return state;
