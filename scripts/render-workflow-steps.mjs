#!/usr/bin/env node
// Round-trip JavaScript step bodies between <Project>/steps/<StepKey>.js and the
// project's tracked Workflow.json, so collector logic is edited as plain files
// and reviewed as real diffs.
//
//   node scripts/render-workflow-steps.mjs <Project> --extract   # Workflow.json -> steps/*.js
//   node scripts/render-workflow-steps.mjs <Project>             # steps/*.js -> Workflow.json
//   node scripts/render-workflow-steps.mjs <Project> --check     # fail if Workflow.json is stale
//
// A step is any node with run.script.code; the file name is the node key.
// <Project> is a folder of this public tree (the directory above scripts/).

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { expand, collapse } from "../tools/defang-embed.mjs";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDirectory, ".."); // the public-edition root
const args = process.argv.slice(2);
const project = args.find((a) => !a.startsWith("--"));
const flags = new Set(args.filter((a) => a.startsWith("--")));
if (!project) {
  console.error("usage: node scripts/render-workflow-steps.mjs <Project> [--extract|--check]");
  process.exit(2);
}
const projectDirectory = path.join(repoRoot, project);
const workflowFile = path.join(projectDirectory, "Workflow.json");
const stepsDirectory = path.join(projectDirectory, "steps");
const current = fs.readFileSync(workflowFile, "utf8");
const indentMatch = current.match(/^\{\r?\n([ \t]+)"/);
const indent = indentMatch ? indentMatch[1] : 2;
const trailingNewline = current.endsWith("\n");
const workflow = JSON.parse(current);

const steps = [];
function walk(node) {
  if (Array.isArray(node)) {
    node.forEach(walk);
  } else if (node && typeof node === "object") {
    for (const [key, value] of Object.entries(node)) {
      if (value && typeof value === "object" && value.run?.script && typeof value.run.script.code === "string") {
        steps.push({ key, holder: value });
      }
      walk(value);
    }
  }
}
walk(workflow.do);
if (steps.length === 0) throw new Error(`no script steps found in ${project}`);
const duplicates = steps.map((s) => s.key).filter((k, i, all) => all.indexOf(k) !== i);
if (duplicates.length) throw new Error(`duplicate step keys: ${duplicates.join(", ")}`);

if (flags.has("--extract")) {
  fs.mkdirSync(stepsDirectory, { recursive: true });
  for (const step of steps) {
    fs.writeFileSync(path.join(stepsDirectory, `${step.key}.js`), collapse(step.holder.run.script.code).replace(/\n?$/, "\n"));
  }
  console.log(`extracted ${steps.length} steps from ${project}/Workflow.json into ${project}/steps/`);
  process.exit(0);
}

let changed = 0;
for (const step of steps) {
  const file = path.join(stepsDirectory, `${step.key}.js`);
  if (!fs.existsSync(file)) throw new Error(`missing ${path.relative(repoRoot, file)}; run --extract first`);
  // A /* @defang */ marker line is replaced by tools/defang.js, the one copy of the rules.
  const code = expand(fs.readFileSync(file, "utf8").replace(/\n$/, ""));
  if (step.holder.run.script.code !== code) {
    step.holder.run.script.code = code;
    changed += 1;
  }
}
const rendered = `${JSON.stringify(workflow, null, indent)}${trailingNewline ? "\n" : ""}`;
if (flags.has("--check")) {
  if (rendered !== current) {
    console.error(`${project}/Workflow.json is stale (${changed} step(s) differ from steps/*.js); run node scripts/render-workflow-steps.mjs "${project}"`);
    process.exit(1);
  }
  console.log(`${project}/Workflow.json is up to date (${steps.length} steps).`);
} else {
  fs.writeFileSync(workflowFile, rendered);
  console.log(`wrote ${project}/Workflow.json (${changed} step(s) updated of ${steps.length})`);
}
