/* @defang */
// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
// Plain code-unit order: Studio Web's string type has no localeCompare, and a fixed
// order keeps the report the same on every runtime.
const compareText = (left, right) => (left < right ? -1 : left > right ? 1 : 0);
const state = untyped($context.outputs?.["Trigger_State"] ?? $context.outputs?.["Initialize_Trigger_Scan"] ?? {});
  const config = state.config ?? {};
  const nowMs = config.nowMs ?? Date.now();
  const graceMs = (config.graceMinutes ?? 60) * 60000;
  const multiplier = config.cadenceMultiplier ?? 2;
  const schedules = state.schedules ?? [];
  const runsBySchedule = state.runsBySchedule ?? {};
  // The job history is read newest first. When the read stopped before the start of the
  // window, the history is known only from jobsCoveredFrom on: a trigger with no run in that
  // part may still have run earlier, so "no run in the window" is not claimed.
  const jobsComplete = state.phases?.jobsComplete === true;
  const jobsCoveredFrom = jobsComplete ? config.from : String(state.oldestScanned || config.to || "");

  // The cron here is Quartz (seven fields, with '?'), which no standard parser
  // reads correctly. Two anchors avoid needing one: Orchestrator's own
  // StartProcessNextOccurrence, and the cadence the job history actually shows.
  const median = values => {
    if (!values.length) return 0;
    const sorted = [...values].sort((left, right) => left - right);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
  };

  const misfires = [];
  let enabledCount = 0;
  for (const schedule of schedules) {
    if (!schedule.enabled && !config.includeDisabled) continue;
    if (schedule.enabled) enabledCount += 1;

    const runs = [...(runsBySchedule[String(schedule.id)] ?? [])]
      .filter(run => run.t)
      .sort((left, right) => compareText(String(left.t), String(right.t)));
    const lastRun = runs.length ? runs[runs.length - 1] : null;
    const lastRunMs = lastRun ? Date.parse(lastRun.t) : 0;

    const gaps = [];
    for (let index = 1; index < runs.length; index += 1) {
      const gap = Date.parse(runs[index].t) - Date.parse(runs[index - 1].t);
      if (Number.isFinite(gap) && gap > 0) gaps.push(gap);
    }
    const cadenceMs = gaps.length >= 2 ? median(gaps) : 0;

    const reasons = [];
    const nextMs = schedule.nextOccurrence ? Date.parse(schedule.nextOccurrence) : 0;
    if (nextMs && nextMs < nowMs - graceMs) reasons.push("next_occurrence_overdue");
    if (!runs.length) {
      if (jobsComplete) reasons.push("no_run_in_window");
    } else if (cadenceMs && nowMs - lastRunMs > multiplier * cadenceMs) {
      reasons.push("missed_expected_run");
    }
    const stopMs = schedule.stopDate ? Date.parse(schedule.stopDate) : 0;
    if (schedule.enabled && stopMs && stopMs < nowMs) reasons.push("stop_date_passed");

    // Orchestrator disables a trigger after N consecutive failures; a trailing run
    // of failures is the most common silent stop and needs no inference.
    if (schedule.failureThreshold > 0) {
      let trailing = 0;
      for (let index = runs.length - 1; index >= 0; index -= 1) {
        if (runs[index].s === "Faulted" || runs[index].s === "Stopped") trailing += 1; else break;
      }
      if (trailing >= schedule.failureThreshold) reasons.push("failure_threshold_reached");
    }

    if (!reasons.length) continue;
    misfires.push({
      triggerName: schedule.name,
      folder: schedule.folder,
      releaseName: schedule.releaseName,
      enabled: schedule.enabled,
      reasons,
      cronSummary: schedule.cronSummary || schedule.cron,
      timeZone: schedule.timeZone,
      expectedNext: schedule.nextOccurrence,
      lastRunAt: lastRun ? lastRun.t : "",
      lastRunState: lastRun ? lastRun.s : "",
      runsInWindow: runs.length,
      observedCadenceMinutes: cadenceMs ? Math.round(cadenceMs / 60000) : null,
      queue: schedule.queue
    });
  }

  const severity = { failure_threshold_reached: 4, next_occurrence_overdue: 3, missed_expected_run: 2, no_run_in_window: 1, stop_date_passed: 1 };
  misfires.sort((left, right) => {
    const rank = rows => Math.max(...rows.reasons.map(reason => severity[reason] ?? 0));
    return rank(right) - rank(left) || compareText(String(left.folder), String(right.folder));
  });

  const errors = state.errors ?? [];
  const ceilingHit = Boolean(state.ceiling);
  const partialReasons = [];
  if (state.ceiling) partialReasons.push(state.ceiling);
  if (errors.length) partialReasons.push("scan_errors");
  if (!jobsComplete && partialReasons.indexOf("job_history_partial") === -1) partialReasons.push("job_history_partial");

  return defang({
    Succeeded: errors.length === 0,
    Window: { from: config.from, to: config.to, lookbackDays: config.lookbackDays },
    Totals: {
      foldersDiscovered: (state.folders ?? []).length,
      foldersSwept: state.foldersSwept ?? 0,
      schedulesScanned: schedules.length,
      enabledSchedules: enabledCount,
      triggeredJobs: state.counts?.triggeredJobs ?? 0,
      misfires: misfires.length
    },
    Misfires: misfires.slice(0, config.maxRows ?? 50),
    Coverage: {
      complete: !ceilingHit && errors.length === 0 && jobsComplete && (state.foldersSwept ?? 0) === (state.folders ?? []).length,
      partialReasons,
      foldersDiscovered: (state.folders ?? []).length,
      foldersSwept: state.foldersSwept ?? 0,
      jobPagesFetched: state.paging?.jobPages ?? 0,
      jobHistoryComplete: jobsComplete,
      jobsCoveredFrom,
      jobsCoveredTo: config.to,
      rateLimitRetries: state.paging?.retries ?? 0,
      rowsTruncated: Math.max(0, misfires.length - (config.maxRows ?? 50)),
      errors: errors.slice(0, 10)
    },
    Error: {}
  });
