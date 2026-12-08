// Studio Web types $workflow.input from the input schema joined with $input; reading it
  // through this keeps the input reads below from being flagged.
  const untyped = function (value) { return value; };
  const input = untyped($workflow.input ?? $input ?? {});
  const text = value => value === undefined || value === null ? "" : String(value).trim();
  const issues = [];
  const intInput = (name, fallback, low, high) => {
    const raw = input[name];
    if (raw === undefined || raw === null || text(raw) === "") return fallback;
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < low || parsed > high) {
      issues.push({ code: "INVALID_" + name.toUpperCase(),
        message: name + " must be an integer between " + low + " and " + high + "." });
      return fallback;
    }
    return parsed;
  };
  const numInput = (name, fallback, low, high) => {
    const raw = input[name];
    if (raw === undefined || raw === null || text(raw) === "") return fallback;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed < low || parsed > high) {
      issues.push({ code: "INVALID_" + name.toUpperCase(),
        message: name + " must be a number between " + low + " and " + high + "." });
      return fallback;
    }
    return parsed;
  };

  const isoPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,7})?Z$/;
  const nowMs = Date.now();
  let toIso = text(input.To);
  if (toIso && !isoPattern.test(toIso)) {
    issues.push({ code: "INVALID_TO", message: "To must be an ISO-8601 UTC timestamp." });
    toIso = "";
  }
  const toMs = toIso ? Date.parse(toIso) : nowMs;
  const lookbackDays = intInput("LookbackDays", 30, 1, 365);
  const iso = ms => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

  const config = {
    from: iso(toMs - lookbackDays * 86400000),
    to: iso(toMs),
    nowMs: toMs,
    lookbackDays,
    graceMinutes: intInput("GraceMinutes", 60, 1, 10080),
    cadenceMultiplier: numInput("CadenceMultiplier", 2, 1, 10),
    includeDisabled: input.IncludeDisabled === true,
    pageSize: intInput("PageSize", 200, 1, 1000),
    maxPages: intInput("MaxPages", 50, 1, 500),
    maxFolders: intInput("MaxFolders", 200, 1, 2000),
    // Serverless API workflow jobs are stopped at 600 s, so the ceiling stays well under it.
    maxRuntimeSeconds: intInput("MaxRuntimeSeconds", 300, 10, 480),
    maxRows: intInput("MaxRows", 50, 1, 500)
  };

  if (issues.length) {
    throw new Error("INPUT_ERROR:" + encodeURIComponent(JSON.stringify({
      statusCode: 0, issues, context: { window: config.from + "/" + config.to }
    })) + ":INPUT_END");
  }

  return {
    config,
    startedAtMs: nowMs,
    folders: [],
    folderIndex: 0,
    schedules: [],
    runsBySchedule: {},
    counts: { triggeredJobs: 0 },
    // scheduleSkip/scheduleLast page one folder's triggers past the 1000-row page;
    // scheduleRetry marks a schedule request that got HTTP 429 and is retried once.
    paging: { folderSkip: 0, folderPages: 0, folderLast: 0, jobSkip: 0, jobPages: 0, jobLast: 0,
              scheduleSkip: 0, scheduleLast: 0, schedulePages: 0, scheduleRetry: false, retries: 0 },
    phases: { foldersDone: false, schedulesDone: false, jobsDone: false },
    errors: [],
    ceiling: ""
  };
