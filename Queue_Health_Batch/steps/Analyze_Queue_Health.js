/* @defang */
// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const state = untyped($context.outputs?.["Queue_State"] ?? $context.outputs?.["Initialize_Queue_Scan"] ?? {});
  const config = state.config ?? {};
  const nowMs = config.nowMs ?? Date.now();
  const queues = state.queues ?? [];
  const stats = state.stats ?? {};
  const backlogLimitMs = (config.backlogAgeHours ?? 24) * 3600000;

  const rows = [];
  const estate = { stuck: 0, abandoned: 0, failed: 0, retryExhausted: 0, slaBreached: 0, backlog: 0 };
  const estateExceptions = {};

  for (const queue of queues) {
    const bucket = stats[String(queue.id)];
    if (!bucket) continue;
    const backlog = bucket.byStatus?.New ?? 0;
    const oldestNewMs = bucket.oldestNew ? Date.parse(bucket.oldestNew) : 0;
    const backlogAgeHours = oldestNewMs ? Math.round((nowMs - oldestNewMs) / 36000) / 100 : 0;

    estate.stuck += bucket.stuck;
    estate.abandoned += bucket.abandoned;
    estate.failed += bucket.failed;
    estate.retryExhausted += bucket.retryExhausted;
    estate.slaBreached += bucket.slaBreached;
    estate.backlog += backlog;
    for (const [signature, count] of Object.entries(bucket.exceptions ?? {})) {
      estateExceptions[signature] = (estateExceptions[signature] ?? 0) + count;
    }

    const reasons = [];
    if (bucket.stuck) reasons.push("items_stuck_in_progress");
    if (bucket.abandoned) reasons.push("items_abandoned");
    if (bucket.retryExhausted) reasons.push("retries_exhausted");
    if (bucket.slaBreached) reasons.push("sla_breached");
    if (backlog && oldestNewMs && nowMs - oldestNewMs > backlogLimitMs) reasons.push("stale_backlog");
    if (!reasons.length) continue;

    rows.push({
      queue: queue.name,
      folder: queue.folder,
      reasons,
      backlog,
      oldestBacklogItemAt: bucket.oldestNew,
      backlogAgeHours,
      stuckInProgress: bucket.stuck,
      abandoned: bucket.abandoned,
      failed: bucket.failed,
      retriesExhausted: bucket.retryExhausted,
      slaBreached: bucket.slaBreached,
      slaMinutes: queue.slaMinutes,
      maxRetries: queue.maxRetries,
      topException: Object.entries(bucket.exceptions ?? {})
        .sort((left, right) => right[1] - left[1])
        .slice(0, 1)
        .map(([signature, count]) => ({ signature, count }))[0] ?? null,
      samples: (bucket.samples ?? []).slice(0, config.maxSamples ?? 5)
    });
  }

  const severity = row => row.stuckInProgress * 4 + row.retriesExhausted * 3 + row.slaBreached * 3 + row.abandoned * 2 + (row.reasons.includes("stale_backlog") ? row.backlog : 0);
  rows.sort((left, right) => severity(right) - severity(left));

  const exceptions = Object.entries(estateExceptions)
    .map(([signature, count]) => ({ signature, count }))
    .sort((left, right) => right.count - left.count)
    .slice(0, config.maxRows ?? 50);

  const errors = state.errors ?? [];
  const ceilingHit = Boolean(state.ceiling);
  const partialReasons = [];
  if (state.ceiling) partialReasons.push(state.ceiling);
  if (errors.length) partialReasons.push("scan_errors");

  return defang({
    Succeeded: errors.length === 0,
    Window: { from: config.from, to: config.to, lookbackDays: config.lookbackDays },
    Totals: {
      queuesDiscovered: queues.length,
      queuesSwept: state.queuesSwept ?? 0,
      itemsScanned: state.counts?.itemsScanned ?? 0,
      queuesNeedingAttention: rows.length,
      ...estate
    },
    Queues: rows.slice(0, config.maxRows ?? 50),
    Exceptions: exceptions,
    Coverage: {
      complete: !ceilingHit && errors.length === 0 && (state.queuesSwept ?? 0) === queues.length,
      partialReasons,
      queuesDiscovered: queues.length,
      queuesSwept: state.queuesSwept ?? 0,
      itemPagesFetched: state.paging?.itemPages ?? 0,
      rateLimitRetries: state.paging?.retries ?? 0,
      excludedStatuses: ["Successful", "Deleted"],
      windowRule: "Failed, Abandoned and Retried items created in the window; New and In Progress items of any age, created up to the window end.",
      rowsTruncated: Math.max(0, rows.length - (config.maxRows ?? 50)),
      errors: errors.slice(0, 10)
    },
    Error: {}
  });
