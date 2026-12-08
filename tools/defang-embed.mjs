// Embeds tools/defang.js into a step body at its /* @defang */ marker line. Used by
// scripts/generate-tools.mjs, scripts/render-workflow-steps.mjs and the tests, so every
// tool carries the same bytes.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const MARKER = "/* @defang */";
const file = path.join(path.dirname(fileURLToPath(import.meta.url)), "defang.js");

// The function source: tools/defang.js without its leading comment block.
export function defangSource() {
  const lines = fs.readFileSync(file, "utf8").split("\n");
  let start = 0;
  while (start < lines.length && lines[start].startsWith("//")) start++;
  return lines.slice(start).join("\n").replace(/\n+$/, "");
}

export function expand(code) {
  return code.split(MARKER).join(defangSource());
}

// The reverse, for --extract: the embedded source back to the marker.
export function collapse(code) {
  return code.split(defangSource()).join(MARKER);
}
