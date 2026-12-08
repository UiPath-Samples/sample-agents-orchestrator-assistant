// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const state = untyped($context.outputs?.["Batch_Folder_State"] ?? $context.outputs?.["Initialize_Batch"]);
  const escaped = state.config.folderScope.replace(/'/g, "''");
  // The folder itself and its subtree only: "Shared/Finance" must not match a sibling
  // such as "Shared/Finance-Archive", so the prefix carries the path separator.
  return {
    path: "/odata/Folders",
    query: {
      "$filter": "FullyQualifiedName eq '" + escaped + "' or startswith(FullyQualifiedName,'" + escaped + "/')",
      "$select": "Id,FullyQualifiedName",
      "$top": state.config.folderPageSize,
      "$skip": state.folders.skip
    }
  };
