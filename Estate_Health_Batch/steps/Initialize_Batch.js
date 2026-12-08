// Studio Web types $workflow.input from the input schema joined with $input; reading it
  // through this keeps the input reads below from being flagged.
  const untyped = function (value) { return value; };
  const input = untyped($workflow.input ?? {});
  const text = value => value === undefined || value === null ? "" : String(value).trim();
  const integer = (name, fallback, minimum, maximum) => {
    const value = input[name] === undefined || input[name] === null ? fallback : Number(input[name]);
    if (!Number.isInteger(value) || value < minimum || value > maximum) {
      throw new Error(`EHB_BATCH:${name} must be an integer from ${minimum} to ${maximum}.`);
    }
    return value;
  };
  const folderScope = text(input.folderScope);
  const invalidFolderScope =
    !folderScope || folderScope.length > 512 ||
    /[\u0000-\u001f\u007f-\u009f]|\.\.|[?#%&+]/.test(folderScope) ||
    folderScope.startsWith("/") || folderScope.endsWith("/");
  if (invalidFolderScope) {
    throw new Error("EHB_BATCH:folderScope must be a non-empty relative Orchestrator folder path (e.g. Shared/Automation) without control characters, '..', '?', '#', '%', '&', '+', or a leading/trailing slash. The HTTP step does not percent-encode query values.");
  }
  const config = {
    folderScope,
    pageCeiling: integer("pageCeiling", 50, 1, 500),
    // Serverless API workflow jobs are stopped at 600 s, so the ceiling stays well under it.
    runtimeCeiling: integer("runtimeCeiling", 300, 30, 480),
    folderPageSize: integer("folderPageSize", 100, 1, 100),
    jobPageSize: integer("jobPageSize", 100, 1, 100),
    maxFolders: integer("maxFolders", 200, 1, 2000),
    maxJobs: integer("maxJobs", 5000, 1, 100000),
    maxOutputRows: integer("maxOutputRows", 200, 0, 2000),
    samplePerCategory: integer("samplePerCategory", 10, 0, 50)
  };
  return {
    startedAtMs: Date.now(),
    config,
    partialReasons: [],
    folders: { complete: false, done: false, pages: 0, skip: 0, totalCount: null, ids: [], names: [] },
    jobs: { complete: false, done: false, pages: 0, skip: 0, totalCount: null, recordsSeen: 0 },
    counts: {
      healthySuccessful: 0,
      healthyFaulted: 0,
      ambiguousTotal: 0,
      ambiguousByState: {}
    },
    samples: { successful: [], faulted: [], ambiguous: [] },
    outputRows: 0
  };
