// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const state = untyped($context.outputs?.["Job_Signal_State"] ?? $context.outputs?.["Initialize_Job_Signal"] ?? {});
  const source = untyped($context.outputs?.["Job_Page_Response"] ?? {});
  const config = state.config ?? {};
  const statusCode = Number(source?.statusCode ?? 0) || 0;

  const parse = value => {
    if (value === undefined || value === null) return {};
    if (typeof value === "object") return value;
    try { return JSON.parse(String(value)); } catch { return {}; }
  };
  const content = parse(source?.content);
  const rows = Array.isArray(content?.value) ? content.value : [];

  if (statusCode < 200 || statusCode >= 300) {
    // HTTP 429: wait and retry the same page once; a second 429 ends the scan.
    if (statusCode === 429 && !state.paging?.retryPending) {
      return { ...state, paging: { ...(state.paging ?? {}), retryPending: true, retries: (state.paging?.retries ?? 0) + 1, lastPageSize: 0 } };
    }
    return {
      ...state,
      errors: [...(state.errors ?? []), { page: state.paging?.pages ?? 0, statusCode,
        code: statusCode === 429 ? "RATE_LIMITED" : "JOBS_PAGE_FAILED",
        message: "Orchestrator returned status " + statusCode + (statusCode === 429 ? " again after one retry." : ".") }],
      paging: { ...(state.paging ?? {}), done: true, retryPending: false, lastPageSize: 0 },
      ceiling: state.ceiling || (statusCode === 429 ? "rate_limited" : "page_error")
    };
  }

  const clean = value => String(value ?? "")
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Job messages carry remote content verbatim -- live data contains third-party
  // HTML from failing sites. Strip markup and control characters before any of it
  // reaches an example, and never retain the raw body.
  const fingerprint = raw => {
    const original = clean(raw);
    const facets = { httpStatus: "", urlHost: "" };
    const status = original.match(/HTTP Status:\s*(\d{3})/i);
    if (status) facets.httpStatus = status[1];
    const url = original.match(/https?:\/\/([A-Za-z0-9.\-]{1,120})/);
    if (url) facets.urlHost = url[1];
    // Strip markup first so neither the signature nor the retained example can
    // carry remote HTML into an agent's context.
    const stripped = original.replace(/<\/?[A-Za-z][^>]{0,200}>/g, " ").replace(/\s+/g, " ").trim();
    let masked = stripped.replace(/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g, "<guid>");
    masked = masked.replace(/https?:\/\/[^\s"'<>]+/g, "<url>");
    masked = masked.replace(/\d{4}-\d{2}-\d{2}[T ][0-9:.]+Z?/g, "<ts>");
    masked = masked.replace(/HTTP Status:\s*\d{3}/gi, "HTTP Status: <status>");
    masked = masked.replace(/\b\d+\b/g, "<n>");
    masked = masked.replace(/\s+/g, " ").trim();
    // URLs are masked in the example too: it is shown to the agent by default.
    const example = stripped.replace(/https?:\/\/[^\s"'<>]+/g, "<url>").slice(0, 200);
    return { key: masked.slice(0, 160) || "[no message]", facets, example };
  };

  // Every aggregate is folded in place; the previous per-job array is gone.
  // Maps keyed by Orchestrator data (messages, process, host and folder names) have no
  // prototype, so a key such as constructor or __proto__ is ordinary data.
  const dict = source => {
    const map = { __proto__: null };
    for (const [key, value] of Object.entries(source ?? {})) map[key] = value;
    return map;
  };
  const signatures = dict(state.signatures);
  const byState = { ...(state.counts?.byState ?? {}) };
  const byStateExcluded = { ...(state.counts?.byStateExcluded ?? {}) };
  const kinds = { ...(state.counts?.kinds ?? { production: 0, test: 0, development: 0 }) };

  /* Which runs are not production, on the values Orchestrator actually reports rather than on
     guesses at release names. Manual is production on purpose: an operator starting a job is a
     real run, and calling it a test would hide genuine failures. */
  const TEST_SOURCES = ["TestManager", "PerformanceTesting"];
  const DESIGNER_SOURCES = ["StudioDesktop", "StudioWeb"];
  const TEST_SERVERLESS = ["LoadTest", "PlaywrightTest"];
  const classify = row => {
    const processType = String(row?.ProcessType ?? "");
    const sourceType = String(row?.SourceType ?? "");
    const serverless = String(row?.ServerlessJobType ?? "");
    if (processType === "TestAutomationProcess") return "test";
    if (TEST_SOURCES.indexOf(sourceType) !== -1) return "test";
    if (TEST_SERVERLESS.indexOf(serverless) !== -1) return "test";
    if (serverless === "StudioWebDesigner") return "development";
    if (DESIGNER_SOURCES.indexOf(sourceType) !== -1) return "development";
    return "production";
  };
  const hosts = dict(state.hosts);
  const pairs = dict(state.pairs);
  const releaseTotals = dict(state.releaseTotals);
  const rerun = {
    series: dict(state.rerun?.series),
    faultedTotal: state.rerun?.faultedTotal ?? 0,
    laterSuccess: state.rerun?.laterSuccess ?? 0,
    releases: dict(state.rerun?.releases)
  };
  const parents = dict(state.parents);
  let parentsIndexed = state.parentsIndexed ?? 0;
  let parentsTruncated = state.parentsTruncated ?? 0;
  const names = [...(state.names ?? [])];
  const nameIds = { ...(state.nameIds ?? {}) };
  const children = dict(state.children);
  // Parents are indexed by the first 64 bits of the job GUID; release and folder
  // names are interned so a 30-day estate costs tens of bytes per job, not hundreds.
  const shortKey = value => String(value ?? "").replace(/-/g, "").slice(0, 16);
  // nameIds keys carry an "n:" prefix, so no release or folder name can match an
  // inherited property such as constructor or __proto__.
  const intern = value => {
    const slot = "n:" + value;
    if (slot in nameIds) return nameIds[slot];
    const id = names.length;
    names.push(value);
    nameIds[slot] = id;
    return id;
  };
  let scanned = state.counts?.scanned ?? 0;
  let lastScanned = state.lastScanned ?? "";
  const window = config.rerunWindow ?? 3;
  const maxParents = config.maxParentCandidates ?? 50000;

  for (const row of rows) {
    scanned += 1;
    const rowCreated = String(row?.CreationTime ?? "");
    if (rowCreated && rowCreated > lastScanned) lastScanned = rowCreated;
    const jobState = String(row?.State ?? "Unknown");

    /* A failing test run is not a service-health problem, so it is counted and then left out
       of every signal below. byState stays aligned with the signals by holding production
       only; byStateExcluded carries the rest so nothing disappears. */
    const kind = classify(row);
    kinds[kind] = (kinds[kind] ?? 0) + 1;
    if (kind !== "production") {
      byStateExcluded[jobState] = (byStateExcluded[jobState] ?? 0) + 1;
      continue;
    }
    byState[jobState] = (byState[jobState] ?? 0) + 1;

    const key = String(row?.Key ?? "");
    const release = String(row?.ReleaseName ?? "");
    const host = String(row?.HostMachineName ?? "");
    const parentKey = row?.ParentJobKey ? String(row.ParentJobKey) : "";
    const folder = String(row?.OrganizationUnitFullyQualifiedName ?? "");
    const created = String(row?.CreationTime ?? "");
    if (host) hosts[host] = true;

    // 2. Host variance inputs: per host/release pair and per release totals over
    // terminal outcomes only.
    if (jobState === "Successful" || jobState === "Faulted") {
      const pairKey = (host || "<none>") + "||" + (release || "<none>");
      const pair = pairs[pairKey] ?? { host: host || "<none>", release: release || "<none>", total: 0, faulted: 0 };
      pair.total += 1;
      if (jobState === "Faulted") pair.faulted += 1;
      pairs[pairKey] = pair;
      const totals = releaseTotals[release || "<none>"] ?? { total: 0, faulted: 0 };
      totals.total += 1;
      if (jobState === "Faulted") totals.faulted += 1;
      releaseTotals[release || "<none>"] = totals;
    }

    // 3. Rerun sensitivity, folded in arrival order (pages are $orderby CreationTime asc).
    // Each faulted run waits for up to `window` later runs of the same release and
    // version; a Successful one among them counts it as retry-sensitive.
    const seriesKey = (release || "<none>") + "@@" + String(row?.ReleaseVersionId ?? "");
    const pending = rerun.series[seriesKey] ?? [];
    const stillPending = [];
    for (const left of pending) {
      if (jobState === "Successful") {
        rerun.laterSuccess += 1;
        rerun.releases[release || "<none>"] = (rerun.releases[release || "<none>"] ?? 0) + 1;
      } else if (left > 1) {
        stillPending.push(left - 1);
      }
    }
    if (jobState === "Faulted") {
      rerun.faultedTotal += 1;
      stillPending.push(window);
    }
    if (stillPending.length) rerun.series[seriesKey] = stillPending;
    else delete rerun.series[seriesKey];

    // 4. False green inputs. Children aggregate per parent. Every job is indexed
    // compactly as a potential parent (a child can itself be a parent): Successful
    // ones carry release|folder|created, others an empty string, so that an
    // out-of-window parent can still be told apart from a non-successful one.
    if (parentKey) {
      const bucket = children[parentKey] ?? { total: 0, faulted: 0, releases: dict() };
      bucket.releases = dict(bucket.releases);
      bucket.total += 1;
      if (jobState === "Faulted") {
        bucket.faulted += 1;
        if (release && Object.keys(bucket.releases).length < 5) bucket.releases[release] = true;
      }
      children[parentKey] = bucket;
    }
    if (key) {
      if (parentsIndexed < maxParents) {
        parents[shortKey(key)] = jobState === "Successful"
          ? intern(release) + "|" + intern(folder) + "|" + created
          : "";
        parentsIndexed += 1;
      } else {
        parentsTruncated += 1;
      }
    }

    // 1. Fault signatures.
    if (jobState !== "Faulted") continue;
    // Live evidence: JobError is populated on ~2% of jobs while Info carries the
    // real message on every faulted one, so Info leads the precedence chain.
    const raw = row?.Info || row?.JobError || ("[no message] " + (row?.ErrorCode ?? "unknown"));
    const { key: signatureKey, facets, example } = fingerprint(raw);
    const bucket = signatures[signatureKey] ?? {
      count: 0, releases: dict(), hosts: dict(), folders: dict(), httpStatuses: dict(), urlHosts: dict(),
      firstSeen: "", lastSeen: "", example: ""
    };
    for (const field of ["releases", "hosts", "folders", "httpStatuses", "urlHosts"]) bucket[field] = dict(bucket[field]);
    bucket.count += 1;
    if (release) bucket.releases[release] = true;
    if (host) bucket.hosts[host] = true;
    if (folder) bucket.folders[folder] = true;
    if (facets.httpStatus) bucket.httpStatuses[facets.httpStatus] = true;
    if (facets.urlHost) bucket.urlHosts[facets.urlHost] = true;
    if (created && (!bucket.firstSeen || created < bucket.firstSeen)) bucket.firstSeen = created;
    if (created && (!bucket.lastSeen || created > bucket.lastSeen)) bucket.lastSeen = created;
    if (!bucket.example) bucket.example = example;
    signatures[signatureKey] = bucket;
  }

  return {
    ...state,
    signatures,
    counts: { scanned, byState, kinds, byStateExcluded,
              total: Number(content?.["@odata.count"] ?? 0) || state.counts?.total || 0 },
    hosts,
    pairs,
    releaseTotals,
    rerun,
    parents,
    parentsIndexed,
    parentsTruncated,
    names,
    nameIds,
    children,
    lastScanned,
    paging: { ...(state.paging ?? {}), retryPending: false, lastPageSize: rows.length }
  };
