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
    issues.push({ code: "INVALID_TO", message: "To must be an ISO-8601 UTC timestamp such as 2026-08-25T00:00:00Z." });
    toIso = "";
  }
  const toMs = toIso ? Date.parse(toIso) : nowMs;
  const lookbackDays = intInput("LookbackDays", 7, 1, 365);
  const fromMs = toMs - lookbackDays * 86400000;
  const fromIso = new Date(fromMs).toISOString().replace(/\.\d{3}Z$/, "Z");
  const resolvedToIso = new Date(toMs).toISOString().replace(/\.\d{3}Z$/, "Z");

  const config = {
    from: fromIso,
    to: resolvedToIso,
    lookbackDays,
    pageSize: intInput("PageSize", 200, 1, 1000),
    maxPages: intInput("MaxPages", 100, 1, 500),
    maxJobs: intInput("MaxJobs", 20000, 1, 200000),
    // Serverless API workflow jobs are stopped at 600 s, so the ceiling stays well under it.
    maxRuntimeSeconds: intInput("MaxRuntimeSeconds", 300, 10, 480),
    minHostSample: intInput("MinHostSample", 5, 1, 1000),
    hostExcessThreshold: numInput("HostExcessThreshold", 0.15, 0.01, 1),
    rerunWindow: intInput("RerunWindow", 3, 1, 20),
    maxSignatures: intInput("MaxSignatures", 25, 1, 200),
    maxRows: intInput("MaxRows", 25, 1, 200),
    maxParentCandidates: intInput("MaxParentCandidates", 50000, 1000, 500000)
  };

  if (issues.length) {
    throw new Error("INPUT_ERROR:" + encodeURIComponent(JSON.stringify({
      statusCode: 0, issues, context: { window: config.from + "/" + config.to }
    })) + ":INPUT_END");
  }

  // State is folded page by page. Nothing per job is retained beyond the compact
  // parent index, so a 30-day window costs the same as a 1-day window apart from
  // the number of distinct parents, hosts, releases and signatures.
  return {
    config,
    startedAtMs: nowMs,
    paging: { skip: 0, pages: 0, done: false, retryPending: false, retries: 0 },
    // The newest CreationTime read so far: pages run oldest first, so when the scan
    // stops early this is how far the window was actually covered.
    lastScanned: "",
    signatures: {},
    counts: { scanned: 0, byState: {}, kinds: { production: 0, test: 0, development: 0 },
              byStateExcluded: {} },
    hosts: {},
    pairs: {},
    releaseTotals: {},
    rerun: { series: {}, faultedTotal: 0, laterSuccess: 0, releases: {} },
    parents: {},
    parentsIndexed: 0,
    parentsTruncated: 0,
    names: [],
    nameIds: {},
    children: {},
    errors: [],
    ceiling: ""
  };
