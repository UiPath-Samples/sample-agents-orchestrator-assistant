// Studio Web types each step's output from the step that wrote it; reading it
// through this keeps those inferred types from flagging the property reads below.
const untyped = function (value) { return value; };
const error = untyped($workflowError) ?? {};
  const text = value => value === undefined || value === null ? "" : (typeof value === "string" ? value : (() => { try { return JSON.stringify(value); } catch (e) { return String(value); } })());
  const clean = value => text(value).replace(/[\u0000-\u001f\u007f-\u009f]/g, " ");
  const candidates = [error?.data?.cause?.statusCode, error?.data?.cause?.code, error?.status, error?.statusCode];
  let statusCode = candidates.map(candidate => Number(candidate)).find(candidate => Number.isInteger(candidate) && candidate >= 100 && candidate <= 599) ?? 0;
  const parts = [error?.message, error?.title, error?.detail, error?.data?.cause?.message, error?.data?.message, error?.data?.detail].map(clean).filter(Boolean);
  const corpus = parts.join(" | ");
  const statusMatch = corpus.match(/HTTP Status:\s*(\d{3})\s*-\s*([^{|]*)/i);
  if (statusMatch) statusCode = Number(statusMatch[1]);
  let upstreamMessage = statusMatch ? statusMatch[2].trim().replace(/\.$/, "").slice(0, 300) : "";
  let upstreamErrorCode = null;
  const bodyStart = corpus.indexOf("{", statusMatch ? statusMatch.index : 0);
  if (bodyStart >= 0) {
    const slice = corpus.slice(bodyStart);
    let body = null;
    for (let close = slice.lastIndexOf("}"); close > 0 && !body; close = slice.lastIndexOf("}", close - 1)) {
      try { body = JSON.parse(slice.slice(0, close + 1)); } catch (e) { body = null; }
    }
    if (body && typeof body === "object") {
      if (body.message) upstreamMessage = clean(body.message).slice(0, 300);
      if (body.errorCode !== undefined && body.errorCode !== null) upstreamErrorCode = Number.isFinite(Number(body.errorCode)) ? Number(body.errorCode) : clean(body.errorCode);
    } else {
      const messageMatch = slice.match(/"message"\s*:\s*"([^"]*)"/);
      if (messageMatch) upstreamMessage = messageMatch[1].slice(0, 300);
      const codeMatch = slice.match(/"errorCode"\s*:\s*"?(\d+)/);
      if (codeMatch) upstreamErrorCode = Number(codeMatch[1]);
    }
  }
  const summary = (parts[0] || "").slice(0, 300);
  return {
    statusCode: statusCode,
    message: upstreamMessage || summary || "The Orchestrator request failed.",
    errorCode: upstreamErrorCode
  };
