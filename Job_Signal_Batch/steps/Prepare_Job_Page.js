// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const state = untyped($context.outputs?.["Job_Signal_State"] ?? $context.outputs?.["Initialize_Job_Signal"] ?? {});
  const config = state.config ?? {};
  const paging = state.paging ?? { skip: 0 };

  // Only the fields the four analyses need. Keeping the projection tight is what
  // makes a 20k-job window affordable inside workflow context.
  const select = [
    "Key", "State", "CreationTime", "StartTime", "EndTime", "ReleaseName",
    "ReleaseVersionId", "HostMachineName", "Info", "JobError", "ErrorCode",
    "ParentJobKey", "OrganizationUnitId", "OrganizationUnitFullyQualifiedName",
    /* What kind of run this was. Without these three a Test Manager run and a scheduled
       production run are indistinguishable, so a failing test counts as an outage. */
    "SourceType", "ProcessType", "ServerlessJobType"
  ].join(",");

  return {
    // True when the last request was rate limited: the workflow waits before this retry.
    retryWait: Boolean(paging.retryPending),
    endpoint: "/odata/Jobs",
    headers: {},
    query: {
      "$select": select,
      "$filter": "CreationTime ge " + config.from + " and CreationTime le " + config.to,
      // Id breaks ties, so jobs created in the same instant are not skipped or read twice across pages.
      "$orderby": "CreationTime asc,Id asc",
      "$top": String(config.pageSize ?? 200),
      "$skip": String(paging.skip ?? 0),
      "$count": "true"
    }
  };
