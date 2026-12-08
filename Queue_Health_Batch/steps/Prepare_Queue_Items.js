// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const state = untyped($context.outputs?.["Queue_State"] ?? $context.outputs?.["Initialize_Queue_Scan"] ?? {});
  const config = state.config ?? {};
  const queue = (state.queues ?? [])[state.queueIndex ?? 0] ?? { id: 0, folderId: 0 };
  // Successful and Deleted items are excluded deliberately: they are the bulk of a
  // busy queue and none of the findings depend on them. The exclusion is reported.
  const actionable = "(Status eq 'New' or Status eq 'InProgress' or Status eq 'Failed' or Status eq 'Abandoned' or Status eq 'Retried')";
  const open = "(Status eq 'New' or Status eq 'InProgress')";
  // /odata/QueueItems rejects CreationTime in $filter and $orderby (400 Invalid OData
  // query options), so the window cannot be asked for. A queue is read in up to two passes,
  // both ordered by Id, which grows with creation time:
  //   "recent"  every actionable item, newest first, until an item older than the window
  //             shows the window has been passed (or the queue ends);
  //   "older"   only when "recent" stopped at the window: the New and In Progress items below
  //             the lowest Id already read, oldest first. An item stuck for weeks or an old
  //             backlog is still open today, whatever the window.
  const older = state.paging?.itemPhase === "older";
  const filter = older
    ? "QueueDefinitionId eq " + String(queue.id ?? 0) + " and " + open + " and Id lt " + String(state.paging?.itemBoundaryId ?? 0)
    : "QueueDefinitionId eq " + String(queue.id ?? 0) + " and " + actionable;
  return {
    // True when the last request was rate limited: the workflow waits before this retry.
    retryWait: Boolean(state.paging?.itemRetry),
    endpoint: "/odata/QueueItems",
    headers: { "X-UIPATH-OrganizationUnitId": String(queue.folderId ?? 0) },
    query: {
      "$select": "Id,Reference,Status,CreationTime,StartProcessing,EndProcessing,DueDate,RiskSlaDate,RetryNumber,ProcessingException,ProcessingExceptionType,QueueDefinitionId",
      "$filter": filter,
      "$orderby": older ? "Id asc" : "Id desc",
      "$top": String(config.itemPageSize ?? 100),
      "$skip": String(state.paging?.itemSkip ?? 0),
      "$count": "true"
    }
  };
