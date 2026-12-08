// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const state = untyped($context.outputs?.["Queue_State"] ?? $context.outputs?.["Initialize_Queue_Scan"] ?? {});
  const source = untyped($context.outputs?.["Queue_Pages_Response"] ?? {});
  const statusCode = Number(source?.statusCode ?? 0) || 0;
  const parse = value => typeof value === "object" && value !== null ? value : (() => {
    try { return JSON.parse(String(value)); } catch { return {}; }
  })();
  const content = parse(source?.content);
  const rows = Array.isArray(content?.value) ? content.value : [];
  if (statusCode < 200 || statusCode >= 300) {
    // HTTP 429: wait and retry the same page once; a second 429 ends the scan.
    if (statusCode === 429 && !state.paging?.queueRetry) {
      return { ...state, paging: { ...(state.paging ?? {}), queueRetry: true, retries: (state.paging?.retries ?? 0) + 1, queueLast: 0 } };
    }
    return {
      ...state,
      errors: [...(state.errors ?? []), { phase: "queues", statusCode, code: statusCode === 429 ? "RATE_LIMITED" : "QUEUES_PAGE_FAILED",
        message: "Orchestrator returned status " + statusCode + (statusCode === 429 ? " again after one retry." : ".") }],
      paging: { ...(state.paging ?? {}), queueRetry: false },
      phases: { ...(state.phases ?? {}), queuesDone: true, itemsDone: true },
      ceiling: state.ceiling || (statusCode === 429 ? "rate_limited" : "page_error")
    };
  }
  const queues = [...(state.queues ?? []), ...rows.map(row => ({
    id: row?.Id,
    name: String(row?.Name ?? ""),
    folderId: row?.OrganizationUnitId,
    folder: String(row?.OrganizationUnitFullyQualifiedName ?? ""),
    slaMinutes: Number(row?.SlaInMinutes ?? 0) || 0,
    riskSlaMinutes: Number(row?.RiskSlaInMinutes ?? 0) || 0,
    maxRetries: Number(row?.MaxNumberOfRetries ?? 0) || 0
  })).filter(queue => Number.isInteger(queue.id))];
  return { ...state, queues, paging: { ...(state.paging ?? {}), queueRetry: false, queueLast: rows.length } };
