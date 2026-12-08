// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const prior = untyped($context.outputs?.["Batch_Job_State"] ?? $context.outputs?.["Batch_Folder_State"] ?? $context.outputs?.["Initialize_Batch"]);
  const response = untyped($context.outputs?.["batch_job_http"] ?? {});
  const state = JSON.parse(JSON.stringify(prior));
  const addReason = code => { if (!state.partialReasons.includes(code)) state.partialReasons.push(code); };
  const status = Number(response?.statusCode ?? response?.code ?? response?.status ?? 0) || 0;
  const parse = value => {
    if (value && typeof value === "object") return value;
    try { return JSON.parse(String(value ?? "{}")); } catch { return {}; }
  };
  const content = parse(response?.content ?? response?.body ?? response?.rawStringBody);
  state.jobs.pages += 1;
  if (status < 200 || status >= 300) {
    addReason("JOB_API_ERROR"); state.jobs.done = true; return state;
  }
  const rows = Array.isArray(content?.value) ? content.value : [];
  const total = Number(content?.["@odata.count"] ?? content?.totalCount);
  if (Number.isFinite(total) && total >= 0) state.jobs.totalCount = total;
  const text = (value, maximum) => {
    if (value === undefined || value === null || typeof value === "object") return "";
    return String(value).replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").trim().slice(0, maximum);
  };
  const sample = (category, value) => {
    if (state.outputRows >= state.config.maxOutputRows) return;
    if (state.samples[category].length >= state.config.samplePerCategory) return;
    state.samples[category].push(value); state.outputRows += 1;
  };
  let progress = 0;
  for (const job of rows) {
    const scannedSoFar = state.counts.healthySuccessful + state.counts.healthyFaulted + state.counts.ambiguousTotal;
    if (scannedSoFar >= state.config.maxJobs) break;
    progress += 1;
    const jobState = text(job?.State ?? job?.state, 60);
    const projected = {
      id: text(job?.Id ?? job?.id, 100),
      state: jobState,
      releaseName: text(job?.ReleaseName ?? job?.releaseName, 320),
      key: text(job?.Key ?? job?.key, 100),
      startTime: text(job?.StartTime ?? job?.startTime, 60),
      endTime: text(job?.EndTime ?? job?.endTime, 60)
    };
    if (jobState === "Successful") {
      state.counts.healthySuccessful += 1;
      sample("successful", projected);
    } else if (jobState === "Faulted") {
      state.counts.healthyFaulted += 1;
      sample("faulted", projected);
    } else {
      state.counts.ambiguousTotal += 1;
      const key = jobState || "Unknown";
      state.counts.ambiguousByState[key] = (state.counts.ambiguousByState[key] || 0) + 1;
      sample("ambiguous", projected);
    }
  }
  state.jobs.recordsSeen += rows.length;
  state.jobs.skip += rows.length;
  const scannedTotal = state.counts.healthySuccessful + state.counts.healthyFaulted + state.counts.ambiguousTotal;
  if (scannedTotal >= state.config.maxJobs) {
    if (state.jobs.totalCount === null || scannedTotal < state.jobs.totalCount) addReason("MAX_JOBS_REACHED");
    state.jobs.done = true;
  } else if (state.jobs.totalCount !== null && state.jobs.skip >= state.jobs.totalCount) {
    state.jobs.complete = true; state.jobs.done = true;
  } else if (rows.length === 0) {
    if (state.jobs.totalCount === null) state.jobs.complete = true;
    else addReason("JOB_EARLY_EMPTY_PAGE");
    state.jobs.done = true;
  } else if (progress === 0) {
    addReason("JOB_NO_PROGRESS"); state.jobs.done = true;
  }
  const elapsed = (Date.now() - state.startedAtMs) / 1000;
  if (!state.jobs.done && state.jobs.pages >= state.config.pageCeiling) {
    addReason("MAX_JOB_PAGES_REACHED"); state.jobs.done = true;
  } else if (!state.jobs.done && elapsed >= state.config.runtimeCeiling) {
    addReason("MAX_RUNTIME_REACHED"); state.jobs.done = true;
  }
  return state;
