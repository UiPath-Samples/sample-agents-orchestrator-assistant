// Load a tool step body (tools/*.js) the way the API workflow runs it: apply the
// placeholder replacements, then wrap the statements in a Function that takes
// $workflow, $context and $input.
import fs from "node:fs";
import { expand } from "../../tools/defang-embed.mjs";

export function loadBody(file, replacements) {
  let body = expand(fs.readFileSync(file, "utf8"));
  for (const [key, value] of Object.entries(replacements || {})) {
    if (!body.includes(key)) throw new Error(`${file} has no placeholder ${key}`);
    body = body.split(key).join(value);
  }
  const fn = new Function("$workflow", "$context", "$input", body);
  return (ctx) => {
    const c = ctx || {};
    return fn(c.$workflow, c.$context, c.$input);
  };
}
