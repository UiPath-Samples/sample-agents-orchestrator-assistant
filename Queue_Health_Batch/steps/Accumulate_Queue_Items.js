// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const state = untyped($context.outputs?.["Queue_State"] ?? $context.outputs?.["Initialize_Queue_Scan"] ?? {});
  const source = untyped($context.outputs?.["Queue_Items_Response"] ?? {});
  const config = state.config ?? {};
  const queue = (state.queues ?? [])[state.queueIndex ?? 0] ?? { id: 0 };
  const statusCode = Number(source?.statusCode ?? 0) || 0;
  const parse = value => typeof value === "object" && value !== null ? value : (() => {
    try { return JSON.parse(String(value)); } catch { return {}; }
  })();
  const content = parse(source?.content);
  const allRows = Array.isArray(content?.value) ? content.value : [];
  // Client-side window: /odata/QueueItems rejects CreationTime in $filter, so the window
  // is enforced here. Rows are already status-pruned server-side.
  //   - an item created after the window end is left out, whatever its status;
  //   - a New or In Progress item counts whatever its age: it is open now;
  //   - a Failed, Abandoned or Retried item counts only when created inside the window.
  const fromMs = Date.parse(config.from ?? "") || 0;
  const toMs = Date.parse(config.to ?? "") || 0;
  const createdMs = r => Date.parse(r?.CreationTime ?? "") || 0;
  const isOpen = r => r?.Status === "New" || r?.Status === "InProgress";
  const rows = allRows.filter(r => (!toMs || createdMs(r) <= toMs) && (isOpen(r) || createdMs(r) >= fromMs));
  // The "recent" pass reads newest first: a row older than the window means every later
  // row is older too, so the pass stops there. The lowest Id read so far is where the
  // "older" pass for open items takes over.
  const recentPass = state.paging?.itemPhase !== "older";
  const passedWindow = recentPass && allRows.some(r => createdMs(r) > 0 && createdMs(r) < fromMs);
  let boundaryId = Number(state.paging?.itemBoundaryId ?? 0) || 0;
  if (recentPass) {
    for (const r of allRows) {
      const id = Number(r?.Id ?? 0) || 0;
      if (id > 0 && (boundaryId === 0 || id < boundaryId)) boundaryId = id;
    }
  }

  // HTTP 429: wait and retry the same page once; a second 429 ends the sweep, since every
  // further request would be limited the same way.
  if (statusCode === 429 && !state.paging?.itemRetry) {
    return { ...state, paging: { ...(state.paging ?? {}), itemRetry: true, retries: (state.paging?.retries ?? 0) + 1, itemLast: 0 } };
  }
  if (statusCode === 429) {
    return {
      ...state,
      errors: [...(state.errors ?? []), { phase: "items", queue: queue.name, folder: queue.folder, statusCode,
        code: "RATE_LIMITED", message: "Queue scan returned status 429 again after one retry." }],
      paging: { ...(state.paging ?? {}), itemRetry: false, itemLast: 0 },
      phases: { ...(state.phases ?? {}), queuesDone: true, itemsDone: true },
      ceiling: state.ceiling || "rate_limited"
    };
  }
  // One unreadable queue is recorded and skipped rather than ending the sweep.
  if (statusCode < 200 || statusCode >= 300) {
    return {
      ...state,
      errors: [...(state.errors ?? []), { phase: "items", queue: queue.name, folder: queue.folder, statusCode,
        code: "QUEUE_ITEMS_FAILED", message: "Queue scan returned status " + statusCode + "." }],
      queueFailed: true,
      paging: { ...(state.paging ?? {}), itemRetry: false, itemLast: 0 }
    };
  }

  const clean = value => String(value ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/\s+/g, " ").trim();
  const fingerprint = raw => {
    const stripped = clean(raw).replace(/<\/?[A-Za-z][^>]{0,200}>/g, " ").replace(/\s+/g, " ").trim();
    return stripped
      .replace(/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g, "<guid>")
      .replace(/https?:\/\/[^\s"'<>]+/g, "<url>")
      .replace(/\b\d+\b/g, "<n>")
      .trim()
      .slice(0, 160);
  };

  const nowMs = config.nowMs ?? Date.now();
  const stats = { ...(state.stats ?? {}) };
  const key = String(queue.id);
  const bucket = stats[key] ?? {
    byStatus: {}, stuck: 0, abandoned: 0, failed: 0, retryExhausted: 0, slaBreached: 0,
    oldestNew: "", exceptions: {}, samples: []
  };

  for (const row of rows) {
    const status = String(row?.Status ?? "Unknown");
    bucket.byStatus[status] = (bucket.byStatus[status] ?? 0) + 1;
    const created = String(row?.CreationTime ?? "");

    if (status === "New") {
      if (created && (!bucket.oldestNew || created < bucket.oldestNew)) bucket.oldestNew = created;
    }
    if (status === "InProgress") {
      const startedMs = row?.StartProcessing ? Date.parse(row.StartProcessing) : 0;
      // Live queues carry SlaInMinutes = 0, so age is the path that actually runs.
      const limitMs = queue.slaMinutes > 0 ? queue.slaMinutes * 60000 : (config.stuckHours ?? 24) * 3600000;
      if (startedMs && nowMs - startedMs > limitMs) {
        bucket.stuck += 1;
        if (bucket.samples.length < (config.maxSamples ?? 5)) {
          bucket.samples.push({ reference: clean(row?.Reference).slice(0, 120), status, startedAt: String(row?.StartProcessing ?? "") });
        }
      }
    }
    if (status === "Abandoned") bucket.abandoned += 1;
    if (status === "Failed" || status === "Retried") {
      if (status === "Failed") bucket.failed += 1;
      const retries = Number(row?.RetryNumber ?? 0) || 0;
      if (queue.maxRetries > 0 && retries >= queue.maxRetries) bucket.retryExhausted += 1;
      // ProcessingException is an object -- { Reason, Details, Type, ... } -- so
      // stringifying it yields "[object Object]". Reason plus Details is the signal.
      const raw = row?.ProcessingException;
      const detail = raw && typeof raw === "object"
        ? [raw.Reason, raw.Details].filter(Boolean).join(" :: ")
        : raw;
      const type = clean(row?.ProcessingExceptionType || (raw && typeof raw === "object" ? raw.Type : "")) || "Unknown";
      const signature = type + " :: " + (fingerprint(detail) || "[no message]");
      bucket.exceptions[signature] = (bucket.exceptions[signature] ?? 0) + 1;
    }
    const due = row?.DueDate ? Date.parse(row.DueDate) : 0;
    const risk = row?.RiskSlaDate ? Date.parse(row.RiskSlaDate) : 0;
    if ((due && due < nowMs) || (risk && risk < nowMs)) {
      if (status === "New" || status === "InProgress") bucket.slaBreached += 1;
    }
  }

  stats[key] = bucket;
  return {
    ...state,
    stats,
    // Paging and the scan ceiling count SERVER rows (allRows): a page whose rows all fall
    // outside the window filters to zero, and counting filtered rows would read that as
    // the end of the queue.
    counts: { itemsScanned: (state.counts?.itemsScanned ?? 0) + allRows.length },
    paging: { ...(state.paging ?? {}), itemRetry: false, itemLast: allRows.length,
      itemPassedWindow: passedWindow, itemBoundaryId: boundaryId }
  };
