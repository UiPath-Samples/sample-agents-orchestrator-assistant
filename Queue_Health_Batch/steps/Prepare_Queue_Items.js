// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const state = untyped($context.outputs?.["Queue_State"] ?? $context.outputs?.["Initialize_Queue_Scan"] ?? {});
  const config = state.config ?? {};
  const queue = (state.queues ?? [])[state.queueIndex ?? 0] ?? { id: 0, folderId: 0 };
  // Successful and Deleted items are excluded deliberately: they are the bulk of a
  // busy queue and none of the findings depend on them. The exclusion is reported.
  const actionable = "(Status eq 'New' or Status eq 'InProgress' or Status eq 'Failed' or Status eq 'Abandoned' or Status eq 'Retried')";
  return {
    // True when the last request was rate limited: the workflow waits before this retry.
    retryWait: Boolean(state.paging?.itemRetry),
    endpoint: "/odata/QueueItems",
    headers: { "X-UIPATH-OrganizationUnitId": String(queue.folderId ?? 0) },
    query: {
      "$select": "Id,Reference,Status,CreationTime,StartProcessing,EndProcessing,DueDate,RiskSlaDate,RetryNumber,ProcessingException,ProcessingExceptionType,QueueDefinitionId",
      "$filter": "QueueDefinitionId eq " + String(queue.id ?? 0) + " and " + actionable,
      // CreationTime is not filterable/sortable on /odata/QueueItems (400 Invalid
      // OData query options); the window is applied client-side in the accumulator
      // and paging orders by Id, which is monotonic with creation.
      "$orderby": "Id asc",
      "$top": String(config.itemPageSize ?? 100),
      "$skip": String(state.paging?.itemSkip ?? 0),
      "$count": "true"
    }
  };
