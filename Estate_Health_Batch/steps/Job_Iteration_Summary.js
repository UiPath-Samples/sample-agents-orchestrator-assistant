// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const state = untyped($context.outputs?.["Batch_Job_State"]);
    return { page: state.jobs.pages, recordsSeen: state.jobs.recordsSeen, done: state.jobs.done };
