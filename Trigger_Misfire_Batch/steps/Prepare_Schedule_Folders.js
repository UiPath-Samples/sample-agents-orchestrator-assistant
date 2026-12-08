// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const state = untyped($context.outputs?.["Trigger_State"] ?? $context.outputs?.["Initialize_Trigger_Scan"] ?? {});
  const folders = state.folders ?? [];
  const folder = folders[state.folderIndex ?? 0] ?? { id: 0 };
  // ProcessSchedules has no tenant-wide route (HTTP 400 without a folder), so the
  // scan walks folders one at a time using the numeric folder header.
  return {
    // True when the last request was rate limited: the workflow waits before this retry.
    retryWait: Boolean(state.paging?.scheduleRetry),
    endpoint: "/odata/ProcessSchedules",
    headers: { "X-UIPATH-OrganizationUnitId": String(folder.id ?? 0) },
    query: {
      "$select": "Id,Key,Name,Enabled,ReleaseName,ReleaseKey,StartProcessCron,StartProcessCronSummary,StartProcessNextOccurrence,TimeZoneId,StopProcessDate,ConsecutiveJobFailuresThreshold,QueueDefinitionName",
      // A folder can hold more than one page of triggers; Id order keeps the pages stable.
      "$orderby": "Id asc",
      "$top": "1000",
      "$skip": String(state.paging?.scheduleSkip ?? 0),
      "$count": "true"
    }
  };
