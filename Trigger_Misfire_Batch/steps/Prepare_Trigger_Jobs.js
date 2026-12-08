// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const state = untyped($context.outputs?.["Trigger_State"] ?? $context.outputs?.["Initialize_Trigger_Scan"] ?? {});
  const config = state.config ?? {};
  return {
    endpoint: "/odata/Jobs",
    headers: {},
    query: {
      "$select": "Key,State,CreationTime,StartTime,StartingScheduleId,ReleaseName",
      "$filter": "StartingScheduleId ne null and CreationTime ge " + config.from + " and CreationTime le " + config.to,
      // Newest first: when the scan stops at a ceiling, the jobs left unread are the oldest in
      // the window, so each trigger's last run is still its real last run. Id breaks ties, so
      // jobs created in the same instant are not skipped or read twice across pages.
      "$orderby": "CreationTime desc,Id desc",
      "$top": String(config.pageSize ?? 200),
      "$skip": String(state.paging?.jobSkip ?? 0),
      "$count": "true"
    }
  };
