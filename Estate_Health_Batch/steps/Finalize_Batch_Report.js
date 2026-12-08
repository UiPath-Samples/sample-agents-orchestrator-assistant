/* @defang */
// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const state = untyped($context.outputs?.["Batch_Job_State"] ?? $context.outputs?.["Batch_Folder_State"] ?? $context.outputs?.["Initialize_Batch"]);
  const foldersComplete = Boolean(state.folders.complete);
  const jobsComplete = Boolean(state.jobs.complete) || state.folders.ids.length === 0;
  const partialReasons = [...state.partialReasons];
  const complete = foldersComplete && jobsComplete && partialReasons.length === 0;
  const reason = complete
    ? "Full coverage: every folder under folderScope and every job within the configured page/runtime/output ceilings was scanned."
    : (partialReasons.length ? partialReasons.join("; ") : "Coverage incomplete for an unspecified reason.");
  const total = state.counts.healthySuccessful + state.counts.healthyFaulted;
  return defang({
    healthySummary: {
      successful: state.counts.healthySuccessful,
      faulted: state.counts.healthyFaulted,
      total,
      samples: { successful: state.samples.successful, faulted: state.samples.faulted }
    },
    ambiguousSummary: {
      total: state.counts.ambiguousTotal,
      byState: state.counts.ambiguousByState,
      samples: state.samples.ambiguous,
      note: "Ambiguous means the Robot job execution status could not be reconciled to a definitive Successful/Faulted outcome (non-terminal or unmapped Orchestrator job State) -- this tool never fabricates a business-outcome conclusion."
    },
    coverage: {
      complete,
      reason,
      reasons: partialReasons,
      folderScope: state.config.folderScope,
      foldersScanned: state.folders.ids.length,
      foldersPages: state.folders.pages,
      foldersComplete,
      jobsScanned: state.counts.healthySuccessful + state.counts.healthyFaulted + state.counts.ambiguousTotal,
      jobsPages: state.jobs.pages,
      jobsComplete,
      elapsedSeconds: Math.max(0, Math.round((Date.now() - state.startedAtMs) / 1000)),
      ceilings: {
        pageCeiling: state.config.pageCeiling,
        runtimeCeiling: state.config.runtimeCeiling,
        maxFolders: state.config.maxFolders,
        maxJobs: state.config.maxJobs,
        maxOutputRows: state.config.maxOutputRows
      }
    }
  });
