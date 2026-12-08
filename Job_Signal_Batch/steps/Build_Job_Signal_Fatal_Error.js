/* @defang */
// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const error = untyped($workflowError) ?? {};
  const text = value => value === undefined || value === null ? "" : String(value);
  const task = text(error?.originatingTaskName).toLowerCase().replace(/[^a-z0-9]+/g, "");
  const structuredTasks = new Set(["initializejobsignal"]);

  let code = "WORKFLOW_EXECUTION_FAILED";
  let message = "The job signal collection could not complete.";
  if (structuredTasks.has(task)) {
    const match = [error?.title, error?.detail, error?.message].map(text).join(" ").match(/INPUT_ERROR:([^:\s]+):INPUT_END/);
    if (match) {
      try {
        const payload = JSON.parse(decodeURIComponent(match[1]));
        const first = Array.isArray(payload.issues) ? payload.issues[0] : null;
        if (first && /^[A-Z][A-Z0-9_]{0,99}$/.test(String(first.code ?? ""))) {
          code = String(first.code);
          message = String(first.message ?? message).slice(0, 300);
        }
      } catch { /* fall through to the generic error */ }
    }
  }

  return defang({
    Succeeded: false,
    Window: {},
    Totals: {},
    Signatures: [],
    HostVariance: [],
    RerunSensitivity: {},
    FalseGreen: [],
    Coverage: { complete: false, partialReasons: ["fatal_error"], pagesFetched: 0, jobsScanned: 0 },
    Error: { code, message }
  });
