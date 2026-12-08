// Studio Web types each step's output from the step that wrote it; reading it
  // through this keeps those inferred types from flagging the property reads below.
  const untyped = function (value) { return value; };
  const state = untyped($context.outputs?.["Trigger_State"] ?? $context.outputs?.["Initialize_Trigger_Scan"] ?? {});
  const error = untyped($workflowError) ?? {};
  const text = value => value === undefined || value === null ? "" : String(value);
  const statusCode = [error?.data?.cause?.statusCode, error?.data?.cause?.code, error?.status]
    .map(candidate => Number(candidate))
    .find(candidate => Number.isInteger(candidate) && candidate >= 0 && candidate <= 599) ?? 0;
  return {
    ...state,
    errors: [...(state.errors ?? []), {
      phase: "Folder_Pages",
      statusCode,
      code: "TRIGGER_SCAN_PAGE_FAILED",
      message: text(error?.title || error?.detail || error?.message).replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").slice(0, 300) || "A scan request failed."
    }],
    phases: { ...(state.phases ?? {}), foldersDone: true, schedulesDone: true, jobsDone: true },
    ceiling: state.ceiling || "page_error"
  };
