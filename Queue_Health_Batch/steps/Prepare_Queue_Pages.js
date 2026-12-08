// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const state = untyped($context.outputs?.["Queue_State"] ?? $context.outputs?.["Initialize_Queue_Scan"] ?? {});
  // QueueDefinitions is tenant-wide and already carries OrganizationUnitId, so the
  // item sweep needs no separate folder discovery pass.
  return {
    // True when the last request was rate limited: the workflow waits before this retry.
    retryWait: Boolean(state.paging?.queueRetry),
    endpoint: "/odata/QueueDefinitions",
    headers: {},
    query: {
      "$select": "Id,Name,OrganizationUnitId,OrganizationUnitFullyQualifiedName,SlaInMinutes,RiskSlaInMinutes,MaxNumberOfRetries,AcceptAutomaticallyRetry",
      "$orderby": "Id asc",
      "$top": String(state.config?.pageSize ?? 200),
      "$skip": String(state.paging?.queueSkip ?? 0),
      "$count": "true"
    }
  };
