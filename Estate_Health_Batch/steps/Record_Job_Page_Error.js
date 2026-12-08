// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const prior = untyped($context.outputs?.["Batch_Job_State"] ?? $context.outputs?.["Batch_Folder_State"] ?? $context.outputs?.["Initialize_Batch"]);
  const state = JSON.parse(JSON.stringify(prior));
  if (!state.partialReasons.includes("JOB_API_ERROR")) state.partialReasons.push("JOB_API_ERROR");
  state.jobs.pages += 1; state.jobs.done = true; return state;
