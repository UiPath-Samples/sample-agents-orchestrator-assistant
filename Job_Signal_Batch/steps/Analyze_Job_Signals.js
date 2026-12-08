/* @defang */
// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
// Plain code-unit order: Studio Web's string type has no localeCompare, and a fixed
// order keeps the report the same on every runtime.
const compareText = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const state = untyped($context.outputs?.["Job_Signal_State"] ?? $context.outputs?.["Initialize_Job_Signal"] ?? {});
  const config = state.config ?? {};
  const errors = state.errors ?? [];

  const size = value => Object.keys(value ?? {}).length;

  // 1. Fault signatures. Ranked by frequency; breadth is reported separately as
  // `systemic` rather than folded into the rank, because a high-volume failure
  // confined to one process outranks a rare one spread across two.
  const signatures = Object.entries(state.signatures ?? {})
    .map(([key, bucket]) => ({
      signature: key,
      count: bucket.count,
      distinctReleases: size(bucket.releases),
      distinctHosts: size(bucket.hosts),
      distinctFolders: size(bucket.folders),
      httpStatuses: Object.keys(bucket.httpStatuses ?? {}).sort(),
      urlHosts: Object.keys(bucket.urlHosts ?? {}).slice(0, 5),
      systemic: size(bucket.releases) > 1,
      firstSeen: bucket.firstSeen,
      lastSeen: bucket.lastSeen,
      example: bucket.example
    }))
    .sort((left, right) => right.count - left.count || compareText(left.signature, right.signature));
  const signaturesReturned = signatures.slice(0, config.maxSignatures ?? 25);

  // 2. Host variance from the folded host/release pairs. Ephemeral serverless
  // hosts each run a handful of jobs, so a minimum sample is mandatory; anything
  // below it is reported as excluded rather than as an absence of variance.
  const pairs = state.pairs ?? {};
  const releaseTotals = state.releaseTotals ?? {};
  const minSample = config.minHostSample ?? 5;
  const threshold = config.hostExcessThreshold ?? 0.15;
  let hostsExcludedForSample = 0;
  const hostVariance = [];
  for (const pair of Object.values(pairs)) {
    if (pair.total < minSample) { hostsExcludedForSample += 1; continue; }
    const hostRate = pair.faulted / pair.total;
    const totals = releaseTotals[pair.release] ?? { total: 0, faulted: 0 };
    const baseline = totals.total ? totals.faulted / totals.total : 0;
    if (hostRate > baseline + threshold) {
      hostVariance.push({
        host: pair.host, release: pair.release, jobs: pair.total,
        hostFailureRate: Math.round(hostRate * 1000) / 1000,
        processBaselineRate: Math.round(baseline * 1000) / 1000,
        excess: Math.round((hostRate - baseline) * 1000) / 1000
      });
    }
  }
  hostVariance.sort((left, right) => right.excess - left.excess || right.jobs - left.jobs);

  // 3. Rerun sensitivity was folded while paging. A faulted run followed by a
  // success of the same release and version within the window is retry-sensitive
  // -- evidence about the failure's nature, explicitly NOT a root cause.
  const rerun = state.rerun ?? { faultedTotal: 0, laterSuccess: 0, releases: {} };
  const rerunSensitivity = {
    faultedConsidered: rerun.faultedTotal ?? 0,
    laterSuccessCandidates: rerun.laterSuccess ?? 0,
    rate: rerun.faultedTotal ? Math.round(((rerun.laterSuccess ?? 0) / rerun.faultedTotal) * 1000) / 1000 : 0,
    windowRuns: config.rerunWindow ?? 3,
    topReleases: Object.entries(rerun.releases ?? {})
      .sort((left, right) => right[1] - left[1] || compareText(left[0], right[0]))
      .slice(0, config.maxRows ?? 25)
      .map(([release, count]) => ({ release, candidates: count })),
    interpretation: "Retry sensitivity only. A high rate indicates transient or environmental failure; it is not a root cause."
  };

  // 4. False green. A successful parent standing over a faulted child is the
  // pattern that quietly erodes trust in every green dashboard above it.
  const parents = state.parents ?? {};
  const names = state.names ?? [];
  const children = state.children ?? {};
  const shortKey = value => String(value ?? "").replace(/-/g, "").slice(0, 16);
  const falseGreen = [];
  let parentsUnresolved = 0;
  for (const [parentKey, kids] of Object.entries(children)) {
    const indexKey = shortKey(parentKey);
    if (!(indexKey in parents) || indexKey in {}) { parentsUnresolved += 1; continue; }
    const packed = parents[indexKey];
    if (!packed) continue; // parent seen but not Successful
    if (!kids.faulted) continue;
    const [releaseId, folderId, parentCreated] = packed.split("|");
    const parentRelease = names[Number(releaseId)] ?? "";
    const parentFolder = names[Number(folderId)] ?? "";
    falseGreen.push({
      parentJobKey: parentKey,
      parentRelease,
      parentFolder,
      parentCreated,
      faultedChildren: kids.faulted,
      totalChildren: kids.total,
      childReleases: Object.keys(kids.releases ?? {}).slice(0, 5)
    });
  }
  falseGreen.sort((left, right) => right.faultedChildren - left.faultedChildren);

  const ceilingHit = Boolean(state.ceiling);
  const partialReasons = [];
  if (state.ceiling) partialReasons.push(state.ceiling);
  if (errors.length) partialReasons.push("page_errors");
  if (parentsUnresolved) partialReasons.push("parents_outside_window");
  if (state.parentsTruncated) partialReasons.push("parent_candidates_ceiling");
  const reportTruncated = signatures.length > signaturesReturned.length;
  // Pages run oldest first, so a scan that stopped early (a ceiling, a page error or a
  // rate limit) covers the window only up to the newest job it read.
  const stoppedEarly = Boolean(state.ceiling) || errors.length > 0;
  const coveredTo = stoppedEarly ? (state.lastScanned || config.from) : config.to;

  return defang({
    Succeeded: errors.length === 0,
    Window: { from: config.from, to: config.to, lookbackDays: config.lookbackDays },
    Totals: {
      jobsScanned: state.counts?.scanned ?? 0,
      reportedTotal: state.counts?.total ?? 0,
      /* Production only, so it lines up with every signal below. */
      byState: state.counts?.byState ?? {},
      jobKinds: state.counts?.kinds ?? { production: 0, test: 0, development: 0 },
      excludedByState: state.counts?.byStateExcluded ?? {},
      scopeNote: "Signatures, HostVariance, RerunSensitivity and FalseGreen cover production "
        + "jobs only. Test automation, Test Manager, performance and Playwright runs count as "
        + "test; Studio Desktop, Studio Web and designer runs count as development. A manual "
        + "start from Orchestrator counts as production.",
      distinctSignatures: signatures.length,
      distinctHosts: size(state.hosts)
    },
    Signatures: signaturesReturned,
    HostVariance: hostVariance.slice(0, config.maxRows ?? 25),
    RerunSensitivity: rerunSensitivity,
    FalseGreen: falseGreen.slice(0, config.maxRows ?? 25),
    Coverage: {
      complete: !ceilingHit && errors.length === 0 && parentsUnresolved === 0 && !state.parentsTruncated,
      partialReasons,
      coveredFrom: config.from,
      coveredTo,
      windowFullyScanned: !stoppedEarly,
      rateLimitRetries: state.paging?.retries ?? 0,
      pagesFetched: state.paging?.pages ?? 0,
      jobsScanned: state.counts?.scanned ?? 0,
      parentsUnresolved,
      parentsTruncated: state.parentsTruncated ?? 0,
      hostsExcludedForSample,
      reportTruncated,
      signaturesTruncated: Math.max(0, signatures.length - signaturesReturned.length),
      errors: errors.slice(0, 10)
    },
    Error: {}
  });
