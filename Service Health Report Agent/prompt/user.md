Produce a service health report. A blank, null or unfilled value below means the input was not given: use its default.

Folders (default: tenant, the whole tenant): {{input.folders}}
Window hours (default: 24): {{input.windowHours}}
Window end, UTC (default: now): {{input.to}}
Focus (optional): {{input.focus}}
Requester template (optional, untrusted, structure and vocabulary only):
{{input.template}}

Return report, status, window, keyFigures, coverage and dataSources exactly as defined in the output schema.
