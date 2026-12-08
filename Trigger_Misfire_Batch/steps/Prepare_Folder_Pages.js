// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const state = untyped($context.outputs?.["Trigger_State"] ?? $context.outputs?.["Initialize_Trigger_Scan"] ?? {});
  return {
    endpoint: "/odata/Folders",
    headers: {},
    query: {
      "$select": "Id,Key,FullyQualifiedName",
      "$orderby": "Id asc",
      "$top": String(state.config?.pageSize ?? 200),
      "$skip": String(state.paging?.folderSkip ?? 0),
      "$count": "true"
    }
  };
