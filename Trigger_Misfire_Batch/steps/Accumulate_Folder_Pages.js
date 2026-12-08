// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const state = untyped($context.outputs?.["Trigger_State"] ?? $context.outputs?.["Initialize_Trigger_Scan"] ?? {});
  const source = untyped($context.outputs?.["Folder_Pages_Response"] ?? {});
  const statusCode = Number(source?.statusCode ?? 0) || 0;
  const parse = value => typeof value === "object" && value !== null ? value : (() => {
    try { return JSON.parse(String(value)); } catch { return {}; }
  })();
  const content = parse(source?.content);
  const rows = Array.isArray(content?.value) ? content.value : [];
  if (statusCode < 200 || statusCode >= 300) {
    return {
      ...state,
      errors: [...(state.errors ?? []), { phase: "folders", statusCode, code: "FOLDERS_PAGE_FAILED",
        message: "Orchestrator returned status " + statusCode + "." }],
      phases: { ...(state.phases ?? {}), foldersDone: true, schedulesDone: true, jobsDone: true },
      ceiling: state.ceiling || "page_error"
    };
  }
  const folders = [...(state.folders ?? []), ...rows.map(row => ({
    id: row?.Id, key: String(row?.Key ?? ""), path: String(row?.FullyQualifiedName ?? "")
  })).filter(folder => Number.isInteger(folder.id))];
  return { ...state, folders, paging: { ...(state.paging ?? {}), folderLast: rows.length } };
