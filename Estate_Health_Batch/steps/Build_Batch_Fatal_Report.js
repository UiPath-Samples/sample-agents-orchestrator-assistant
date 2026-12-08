/* @defang */
// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const error = untyped($batchError) ?? {};
  const detail = String(error?.title ?? error?.detail ?? error?.message ?? "");
  const match = detail.match(/EHB_BATCH:([^\n]+)/);
  const message = (match ? match[1] : "The estate health batch could not start or complete.").trim().slice(0, 500);
  return defang({
    healthySummary: { successful: 0, faulted: 0, total: 0, samples: { successful: [], faulted: [] } },
    ambiguousSummary: { total: 0, byState: {}, samples: [], note: "Ambiguous means the Robot job execution status could not be reconciled to a definitive Successful/Faulted outcome (non-terminal or unmapped Orchestrator job State) -- this tool never fabricates a business-outcome conclusion." },
    coverage: {
      complete: false,
      reason: "WORKFLOW_EXECUTION_FAILED: " + message,
      reasons: ["WORKFLOW_EXECUTION_FAILED"],
      folderScope: "",
      foldersScanned: 0,
      foldersPages: 0,
      foldersComplete: false,
      jobsScanned: 0,
      jobsPages: 0,
      jobsComplete: false,
      elapsedSeconds: 0,
      ceilings: {}
    }
  });
