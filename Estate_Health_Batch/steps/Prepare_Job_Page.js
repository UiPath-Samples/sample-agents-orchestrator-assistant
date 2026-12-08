// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const state = untyped($context.outputs?.["Batch_Job_State"] ?? $context.outputs?.["Batch_Folder_State"] ?? $context.outputs?.["Initialize_Batch"]);
  const ids = (state.folders.ids || []).slice(0, state.config.maxFolders);
  const filter = "(" + ids.map(id => "OrganizationUnitId eq " + id).join(" or ") + ")";
  return {
    path: "/odata/Jobs",
    query: {
      "$filter": filter,
      "$select": "Id,State,StartTime,EndTime,ReleaseName,Key,OrganizationUnitId",
      "$orderby": "Id",
      "$top": state.config.jobPageSize,
      "$skip": state.jobs.skip
    }
  };
