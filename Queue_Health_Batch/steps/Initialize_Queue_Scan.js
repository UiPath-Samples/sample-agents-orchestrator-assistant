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

  const isoPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,7})?Z$/;
  const nowMs = Date.now();
  let toIso = text(input.To);
  if (toIso && !isoPattern.test(toIso)) {
    issues.push({ code: "INVALID_TO", message: "To must be an ISO-8601 UTC timestamp." });
    toIso = "";
  }
  const toMs = toIso ? Date.parse(toIso) : nowMs;
  const lookbackDays = intInput("LookbackDays", 7, 1, 365);
  const iso = ms => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

  const config = {
    from: iso(toMs - lookbackDays * 86400000),
    to: iso(toMs),
    nowMs: toMs,
    lookbackDays,
    stuckHours: intInput("StuckHours", 24, 1, 8760),
    backlogAgeHours: intInput("BacklogAgeHours", 24, 1, 8760),
    pageSize: intInput("PageSize", 200, 1, 1000),
    // /odata/QueueItems rejects $top above 100 with errorCode 1009, unlike
    // Jobs, Folders, ProcessSchedules and QueueDefinitions.
    itemPageSize: Math.min(intInput("ItemPageSize", 100, 1, 100), 100),
    maxPages: intInput("MaxPages", 50, 1, 500),
    maxQueues: intInput("MaxQueues", 200, 1, 2000),
    maxItems: intInput("MaxItems", 20000, 1, 200000),
    // Serverless API workflow jobs are stopped at 600 s, so the ceiling stays well under it.
    maxRuntimeSeconds: intInput("MaxRuntimeSeconds", 300, 10, 480),
    maxRows: intInput("MaxRows", 50, 1, 500),
    maxSamples: intInput("MaxSamples", 5, 1, 50)
  };

  if (issues.length) {
    throw new Error("INPUT_ERROR:" + encodeURIComponent(JSON.stringify({
      statusCode: 0, issues, context: { window: config.from + "/" + config.to }
    })) + ":INPUT_END");
  }

  return {
    config,
    startedAtMs: nowMs,
    queues: [],
    queueIndex: 0,
    stats: {},
    counts: { itemsScanned: 0 },
    // queueRetry / itemRetry: the last request of that phase got HTTP 429 and is retried
    // once after a wait; retries counts them.
    // itemPhase is the pass over the current queue ("recent", then "older" for open items
    // below itemBoundaryId, the lowest Id the recent pass read); see Prepare_Queue_Items.
    paging: { queueSkip: 0, queuePages: 0, queueLast: 0, itemSkip: 0, itemPages: 0, itemLast: 0,
              itemPhase: "recent", itemBoundaryId: 0, itemPassedWindow: false,
              queueRetry: false, itemRetry: false, retries: 0 },
    phases: { queuesDone: false, itemsDone: false },
    errors: [],
    ceiling: ""
  };
