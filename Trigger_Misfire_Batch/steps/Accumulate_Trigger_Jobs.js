// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const state = untyped($context.outputs?.["Trigger_State"] ?? $context.outputs?.["Initialize_Trigger_Scan"] ?? {});
  const source = untyped($context.outputs?.["Trigger_Jobs_Response"] ?? {});
  const statusCode = Number(source?.statusCode ?? 0) || 0;
  const parse = value => typeof value === "object" && value !== null ? value : (() => {
    try { return JSON.parse(String(value)); } catch { return {}; }
  })();
  const content = parse(source?.content);
  const rows = Array.isArray(content?.value) ? content.value : [];
  if (statusCode < 200 || statusCode >= 300) {
    return {
      ...state,
      errors: [...(state.errors ?? []), { phase: "jobs", statusCode, code: "TRIGGER_JOBS_PAGE_FAILED",
        message: "Orchestrator returned status " + statusCode + "." }],
      phases: { ...(state.phases ?? {}), jobsDone: true },
      ceiling: state.ceiling || "page_error"
    };
  }
  const runsBySchedule = { ...(state.runsBySchedule ?? {}) };
  // Pages arrive newest first, so the last row read is the oldest job the scan has reached.
  let oldestScanned = String(state.oldestScanned ?? "");
  for (const row of rows) {
    const created = String(row?.CreationTime ?? "");
    if (created && (!oldestScanned || created < oldestScanned)) oldestScanned = created;
    const id = String(row?.StartingScheduleId ?? "");
    if (!id) continue;
    const stamp = String(row?.StartTime || row?.CreationTime || "");
    (runsBySchedule[id] = runsBySchedule[id] ?? []).push({ t: stamp, s: String(row?.State ?? "") });
  }
  return {
    ...state,
    runsBySchedule,
    oldestScanned,
    counts: { ...(state.counts ?? {}), triggeredJobs: (state.counts?.triggeredJobs ?? 0) + rows.length },
    paging: { ...(state.paging ?? {}), jobLast: rows.length }
  };
