// Checks scripts/leak-gate.mjs on throwaway trees and zips in the temp folder:
// a clean tree passes; an email address, a UUID the tree did not mint, an org URL,
// a .DS_Store, an unexpected binary or a deny-list match fails with `file:line: rule`;
// ids minted by the tree (.uipx, descriptors, project files, the connection key,
// the solution_folder key) pass; git-ignored paths are skipped; --zip reads every
// text entry, nested .nupkg entries included. The real tree must pass the built-in rules.
// Every address, id and name below is built at run time, so this file carries none of them.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const gatePath = path.join(root, "scripts", "leak-gate.mjs");
if (!fs.existsSync(gatePath)) {
  console.error(`FAIL: ${gatePath} is missing`);
  process.exit(1);
}

// The generator's name-based ids, which the gate derives for each .uipx project.
const { entryPointId, toolResourceId } = await import(pathToFileURL(path.join(root, "scripts", "generate-tools.mjs")).href);

let failures = 0;
let checks = 0;
const check = (ok, msg) => { checks++; if (!ok) { failures++; console.error(`FAIL: ${msg}`); } };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "leak-gate-test-"));
process.on("exit", () => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const newDir = (label) => fs.mkdtempSync(path.join(tmp, `${label}-${n++}-`));

const id = () => crypto.randomUUID();
const EMAIL = ["some", "one"].join("") + "@" + "example" + ".com";
const ORG = "acme" + "org";
// A made-up deny word: the internal deny list is never named or read by the public tests.
const DENY_WORD = "quuxcorp";
const DS = ".DS_" + "Store";

// The folder key `uip solution` gives solution_folder: SHA-256 of the name read as a .NET Guid.
const sha = crypto.createHash("sha256").update("solution_folder", "utf8").digest();
const h = (i) => sha[i].toString(16).padStart(2, "0");
const FOLDER_KEY = [h(3) + h(2) + h(1) + h(0), h(5) + h(4), h(7) + h(6), h(8) + h(9), [10, 11, 12, 13, 14, 15].map(h).join("")].join("-");

const M = {
  solution: id(), project: id(), agentProject: id(), pkgKey: id(), procKey: id(), entry: entryPointId("Proj"),
  agentId: id(), resId: toolResourceId("Proj"), connection: id(), activityType: id(), fixture: id(),
};
const json = (o) => JSON.stringify(o, null, 2) + "\n";

function cleanFiles() {
  return {
    ".gitignore": "dist/\n.DS_Store\n.agent-builder/\nuserProfile/\n",
    "Sample.uipx": json({ SolutionId: M.solution, Projects: [
      { Type: "Api", ProjectRelativePath: "Proj/project.uiproj", Id: M.project },
      { Type: "Agent", ProjectRelativePath: "Agent/project.uiproj", Id: M.agentProject },
    ] }),
    "resources/solution_folder/package/Proj.json": json({ resource: { name: "Proj", projectKey: M.project, key: M.pkgKey } }),
    "resources/solution_folder/process/api/Proj.json": json({ resource: {
      key: M.procKey, projectKey: M.project,
      runtimeDependencies: [{ resourceKey: M.connection, bindingKey: M.connection, folderKey: FOLDER_KEY,
        bindingValues: { connectionId: { defaultValue: M.connection } } }],
      spec: { package: { key: M.pkgKey }, entryPointUniqueId: M.entry,
        entryPoints: JSON.stringify({ $schema: "https://cloud.uipath.com/draft/2024-12/entry-point", entryPoints: [{ uniqueId: M.entry }] }, null, 2) },
    } }),
    "resources/solution_folder/connection/uipath-uipath-orchestrator/Conn.json": json({ resource: { kind: "connection", key: M.connection } }),
    "scripts/generate-tools.mjs": `export const CONNECTION_KEY = "${M.connection}";\n`,
    "tools/workflow.template.json": json({ step: { uiPathActivityTypeId: M.activityType, connectionResourceId: "__CONNECTION_KEY__" } }),
    "Proj/Workflow.json": json({ step: { uiPathActivityTypeId: M.activityType, connectionResourceId: M.connection,
      note: "GUIDs bare, for example Key eq 00000000-0000-0000-0000-000000000000" } }),
    "Proj/entry-points.json": json({ $schema: "https://cloud.uipath.com/draft/2024-12/entry-point", entryPoints: [{ uniqueId: M.entry }] }),
    "Proj/bindings_v2.json": json({ resources: [{ key: M.connection, value: { ConnectionId: { defaultValue: M.connection } } }] }),
    "Agent/agent.json": json({ projectId: M.agentId, name: "Agent" }),
    "Agent/resources/Proj/resource.json": json({ id: M.resId, referenceKey: M.procKey, name: "Proj" }),
    "scripts/leak-gate.allow": `# synthetic fixture ids\n${M.fixture}  only: tests/\n`,
    "tests/fixtures/rows.json": json([{ Key: M.fixture, Robot: { "Robot@odata.navigationLink": "Robots(1)" } }]),
    "README.md": "# Sample\n\nOpen https://cloud.uipath.com/<org>/<tenant>/orchestrator_/ to start.\n",
    "dist/ignored.json": json({ who: EMAIL, stray: id() }),
    "Agent/.agent-builder/agent.json": json({ who: EMAIL }),
    "logo.png": Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]),
  };
}

function writeTree(dir, files) {
  for (const [rel, body] of Object.entries(files)) {
    if (body === null) continue;
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, body);
  }
  return dir;
}
const tree = (changes = {}) => writeTree(newDir("tree"), { ...cleanFiles(), ...changes });
const gate = (args) => {
  const r = spawnSync(process.execPath, [gatePath, ...args], { encoding: "utf8" });
  return { status: r.status, out: (r.stdout || "") + (r.stderr || "") };
};
const denyFile = (lines) => { const f = path.join(newDir("deny"), "deny.txt"); fs.writeFileSync(f, lines.join("\n") + "\n"); return f; };
const expectPass = (args, label) => { const r = gate(args); check(r.status === 0, `${label}: exit 0, got ${r.status}\n${r.out}`); return r; };
const expectHit = (args, hit, label) => {
  const r = gate(args);
  check(r.status === 1, `${label}: exit 1, got ${r.status}\n${r.out}`);
  check(r.out.includes(hit), `${label}: output has "${hit}"\n${r.out}`);
  return r;
};

// ---- clean tree, minted ids, ignored paths ----
const DENY = denyFile([
  "# synthetic deny list",
  DENY_WORD,
  "frob(co| corp)",
  "widgetron    except: docs/allowed.md",
]);
const clean = tree();
const passed = expectPass([clean, "--deny", DENY], "clean tree");
check(/clean/i.test(passed.out), `clean run says so: ${passed.out}`);

// ---- built-in rules ----
expectHit([tree({ "README.md": `# Sample\n\nmail ${EMAIL} for help\n` })], "README.md:3: email", "email address");
check(!gate([tree({ "README.md": `x ${EMAIL}\n` })]).out.includes(EMAIL), "the email address itself is not echoed");
const stray = id();
expectHit([tree({ "Proj/Workflow.json": json({ step: { uiPathActivityTypeId: M.activityType, connectionResourceId: M.connection, folder: stray } }) })],
  "Proj/Workflow.json:5: uuid not minted by the tree", "stray UUID in a project folder");
expectHit([tree({ "Agent/agent.json": json({ projectId: M.agentId, name: "Agent", tenantId: id() }) })],
  "Agent/agent.json:4: uuid not minted by the tree", "stray UUID at an unminted key of agent.json");
expectHit([tree({ "Agent/resources/Proj/resource.json": json({ id: M.resId, referenceKey: M.procKey, name: "Proj", folderKey: id() }) })],
  "Agent/resources/Proj/resource.json:5: uuid", "stray UUID at an unminted key of resource.json");
expectHit([tree({ "Proj/Workflow.json": json({ step: { uiPathActivityTypeId: id() } }) })],
  "Proj/Workflow.json:3: uuid", "an activity type id that differs from the template's");
expectHit([tree({ "README.md": `see ${stray.toUpperCase()}\n` })], "README.md:1: uuid", "upper-case stray UUID");
expectHit([tree({ "docs/x.md": `key ${M.fixture}\n` })], "docs/x.md:1: uuid", "fixture id outside tests/");
expectPass([tree({ "tests/test-x.mjs": `const K = "${M.fixture}";\n` })], "fixture id inside tests/");
expectHit([tree({ "README.md": `https://cloud.uipath.com/${ORG}/DefaultTenant/orchestrator_/\n` })],
  `README.md:1: org url cloud.uipath.com/${ORG}`, "org URL");
expectHit([tree({ "README.md": `https://staging.uipath.com/${ORG}/x\n` })], "README.md:1: org url staging.uipath.com", "staging org URL");
expectPass([tree({ "README.md": "https://cloud.uipath.com/{org}/{tenant}/x and https://cloud.uipath.com/draft/2024-12/entry-point\n" })], "placeholder org URLs");
expectHit([tree({ ".gitignore": "dist/\n", [DS]: "x" })], `${DS}: .DS_Store file`, ".DS_Store not ignored");
{
  // A public contact address may be allowed, scoped to the paths where it may appear.
  const allowEmail = `${M.fixture}  only: tests/\n${EMAIL}  only: CODE_OF_CONDUCT.md\n`;
  expectPass([tree({ "scripts/leak-gate.allow": allowEmail, "CODE_OF_CONDUCT.md": `email ${EMAIL}\n` })], "allowed email in its own path");
  expectHit([tree({ "scripts/leak-gate.allow": allowEmail, "README.md": `email ${EMAIL}\n` })], "README.md:1: email", "allowed email outside its path");
  const r = gate([tree({ "scripts/leak-gate.allow": `${M.fixture}  only: tests/\n${EMAIL}\n` })]);
  check(r.status === 2 && r.out.includes("leak-gate.allow:2"), `email allow line without only: exit 2, got ${r.status}\n${r.out}`);
}
expectHit([tree({ "Proj/blob.dat": Buffer.from([0x41, 0, 0x42]) })], "Proj/blob.dat: binary file not scanned", "unexpected binary");
{
  const r = gate([tree({ "scripts/leak-gate.allow": `${M.fixture}  only: tests/\nnot-a-guid\n` })]);
  check(r.status === 2 && r.out.includes("leak-gate.allow:2"), `bad allow line: exit 2 naming the line, got ${r.status}\n${r.out}`);
}

// ---- deny list ----
expectHit([tree({ "README.md": `the ${DENY_WORD} tenant\n` }), "--deny", DENY], `README.md:1: deny /${DENY_WORD}/`, "deny word");
expectHit([tree({ "notes.md": "x\nFROBCO ships\n" }), "--deny", DENY], "notes.md:2: deny /frob(co| corp)/", "deny regex, any case");
expectPass([tree({ "docs/allowed.md": "widgetron\n" }), "--deny", DENY], "deny except: path");
expectHit([tree({ "docs/other.md": "widgetron\n" }), "--deny", DENY], "docs/other.md:1: deny /widgetron/", "deny except: other path");
expectHit([tree({ [`docs/${"frob" + "co"}.md`]: "x\n" }), "--deny", DENY], "docs/frobco.md: deny /frob(co| corp)/", "deny match in a path");
check(gate([clean, "--deny", path.join(tmp, "no-such-file")]).status === 2, "missing deny file: exit 2");
check(gate([path.join(tmp, "no-such-tree")]).status === 2, "missing tree: exit 2");

// ---- only the tree's own .gitignore applies, not an enclosing repo's ----
{
  const outer = newDir("repo");
  fs.writeFileSync(path.join(outer, ".gitignore"), "deploy.*.json\n*.key\n");
  spawnSync("git", ["init", "-q", outer]); // git from PATH; the check below holds with or without it
  const inner = writeTree(path.join(outer, "pe"), { ...cleanFiles(), "deploy.uat.json": json({ who: EMAIL, url: `https://cloud.uipath.com/${ORG}/x` }) });
  const r = expectHit([inner], "deploy.uat.json:2: email", "enclosing .gitignore does not hide deploy.uat.json");
  check(r.out.includes(`deploy.uat.json:3: org url cloud.uipath.com/${ORG}`), `deploy.uat.json org url reported\n${r.out}`);
  check(!/userProfile|dist\/|agent-builder/.test(r.out), `the tree's own .gitignore still applies\n${r.out}`);
}

// ---- connection descriptors and id-reference slots ----
const descriptor = (over) => json({ resource: { key: M.procKey, projectKey: M.project, spec: { package: { key: M.pkgKey }, entryPointUniqueId: M.entry }, ...over } });
const procRel = "resources/solution_folder/process/api/Proj.json";
expectHit([tree({ "resources/solution_folder/connection/uipath-uipath-http/Other.json": json({ resource: { kind: "connection", key: id() } }) })],
  "resources/solution_folder/connection/uipath-uipath-http/Other.json:4: connection descriptor key is not CONNECTION_KEY", "a copied connection descriptor");
expectHit([tree({ "resources/solution_folder/connection/uipath-uipath-http/Other.json": json({ resource: { kind: "connection", key: M.pkgKey } }) })],
  "Other.json:4: connection descriptor key is not CONNECTION_KEY", "a connection descriptor reusing another minted id");
expectHit([tree({ "Agent/resources/Proj/resource.json": json({ id: id(), referenceKey: M.procKey, name: "Proj" }) })],
  "Agent/resources/Proj/resource.json:2: uuid not minted by the tree", "planted resource.json id");
{
  // The Docs AI MCP server: its descriptor key and the agent resource's resourceKey are DOCS_MCP_KEY.
  const mcp = id();
  const gen = `export const CONNECTION_KEY = "${M.connection}";\nexport const DOCS_MCP_KEY = "${mcp}";\n`;
  const mcpRel = "resources/solution_folder/mcpServer/platform/docs.json";
  const resRel = "Agent/resources/docs/resource.json";
  const mcpFiles = (descKey, resKey) => ({
    "scripts/generate-tools.mjs": gen,
    [mcpRel]: json({ resource: { kind: "mcpServer", key: descKey } }),
    [resRel]: json({ $resourceType: "mcp", id: toolResourceId("docs"), name: "docs", solutionProperties: { resourceKey: resKey } }),
  });
  expectPass([tree(mcpFiles(mcp, mcp))], "MCP descriptor and resource with DOCS_MCP_KEY");
  expectHit([tree(mcpFiles(id(), mcp))], `${mcpRel}:4: uuid not minted by the tree`, "a copied MCP descriptor key");
  expectHit([tree(mcpFiles(M.pkgKey, mcp))], `${mcpRel}:4: MCP server descriptor key is not DOCS_MCP_KEY`, "an MCP descriptor reusing another minted id");
  expectHit([tree(mcpFiles(mcp, M.pkgKey))], `${resRel}:6: MCP resource key is not DOCS_MCP_KEY`, "an MCP resource pointing at another minted id");
}
expectHit([tree({ "Agent/resources/Proj/resource.json": json({ id: M.resId, referenceKey: M.pkgKey, name: "Proj" }) })],
  "Agent/resources/Proj/resource.json:3: referenceKey is not a process-descriptor key", "resource.json referenceKey pointing at a package");
expectHit([tree({ "Agent/resources/Proj/resource.json": json({ id: M.resId, referenceKey: id(), name: "Proj" }) })],
  "Agent/resources/Proj/resource.json:3: uuid not minted by the tree", "planted referenceKey");
expectHit([tree({ [procRel]: descriptor({ projectKey: M.pkgKey }) })], `${procRel}:4: projectKey is not a .uipx project id`, "descriptor projectKey");
expectHit([tree({ [procRel]: descriptor({ projectKey: id() }) })], `${procRel}:4: uuid not minted`, "planted descriptor projectKey");
expectHit([tree({ [procRel]: descriptor({ spec: { package: { key: M.procKey }, entryPointUniqueId: M.entry } }) })],
  `${procRel}:7: spec.package.key is not a package-descriptor key`, "descriptor spec.package.key");
expectHit([tree({ [procRel]: descriptor({ spec: { package: { key: M.pkgKey }, entryPointUniqueId: M.project } }) })],
  `${procRel}:9: entryPointUniqueId is not an entry-point id`, "descriptor entryPointUniqueId");
expectHit([tree({ "Proj/entry-points.json": json({ entryPoints: [{ uniqueId: id() }] }) })],
  "Proj/entry-points.json:4: uuid not minted by the tree", "planted entry-point id");
// mint paths are anchored to the tree root: copies further down mint nothing
const deep = id();
expectHit([tree({ "tests/fixtures/resources/solution_folder/package/X.json": json({ resource: { key: deep } }) })],
  "tests/fixtures/resources/solution_folder/package/X.json:3: uuid not minted", "descriptor below the root does not mint");
expectHit([tree({ "sub/Other.uipx": json({ SolutionId: deep }) })], "sub/Other.uipx:2: uuid not minted", ".uipx below the root does not mint");
expectHit([tree({ "Unlisted/agent.json": json({ projectId: deep }) })], "Unlisted/agent.json:2: uuid not minted", "agent.json of a project the .uipx does not list");

// ---- boundaries: snake_case, camel case, hyphens, wrapped lines ----
expectHit([tree({ "README.md": `name Proj_${stray}\n` })], "README.md:1: uuid", "UUID after an underscore");
expectHit([tree({ "README.md": `key_${stray}_v2\n` })], "README.md:1: uuid", "UUID between underscores");
const DENY2 = denyFile(["(?<![a-z0-9])frob(?![a-z0-9])", "widget[ _-]?tron[ _-]?works"]);
expectHit([tree({ "README.md": "channel acct_frob_team\n" }), "--deny", DENY2], "README.md:1: deny", "lookaround matches a snake_case form");
expectPass([tree({ "README.md": "frobnicate the frobs\n" }), "--deny", DENY2], "lookaround leaves longer words alone");
for (const form of ["WidgetTronWorks", "widget-tron-works", "widget_tron_works", "Widget Tron Works"]) {
  expectHit([tree({ "README.md": `by ${form}\n` }), "--deny", DENY2], "README.md:1: deny", `separator form ${form}`);
}
expectHit([tree({ "README.md": "# T\n\nmade by Widget\n  Tron Works for you\n" }), "--deny", DENY2],
  "README.md:3: deny /widget[ _-]?tron[ _-]?works/ (across lines)", "name wrapped across lines");
{
  const ok = denyFile(["widget[ _-]?tron", "#! hit: a WidgetTron b", "#! hit: a widget\\ntron b", "#! pass: a widget b"]);
  const r = gate(["--check-deny", ok]);
  check(r.status === 0 && /all passed \(3\)/.test(r.out), `--check-deny passes its examples\n${r.out}`);
  const bad = denyFile(["widget[ _-]?tron", "#! hit: nothing here", "#! pass: WidgetTron"]);
  const r2 = gate(["--check-deny", bad]);
  check(r2.status === 1 && /:2: expected a hit/.test(r2.out) && /:3: expected no hit/.test(r2.out), `--check-deny reports failed examples\n${r2.out}`);
}

// ---- names split into string pieces in code ----
{
  const D = denyFile(["zorbex[ _-]?works", "(?<![a-z0-9])zorbex(?![a-z0-9])"]);
  // Each tree file holds a split form of a synthetic deny word; the gate must join it.
  expectHit([tree({ "tests/a.mjs": `const N = "zor" + "bex";\n` }), "--deny", D], "tests/a.mjs:1: deny /(?<![a-z0-9])zorbex(?![a-z0-9])/ (joined string pieces)", "double-quoted pieces");
  expectHit([tree({ "tests/a.mjs": `const N = 'zor' +'bex';\n` }), "--deny", D], "tests/a.mjs:1: deny", "single-quoted pieces");
  expectHit([tree({ "tests/a.mjs": "const N = `zor` + `bex`;\n" }), "--deny", D], "tests/a.mjs:1: deny", "template-literal pieces");
  expectHit([tree({ "tests/a.mjs": "const N = `zo${\"rb\"}ex`;\n" }), "--deny", D], "tests/a.mjs:1: deny", "a piece inside a template");
  expectHit([tree({ "tests/a.mjs": `const N = ["zo", "rb", "ex"].join("");\n` }), "--deny", D], "tests/a.mjs:1: deny", "an array join");
  expectHit([tree({ "tests/a.mjs": `const N = ["a", "b",\n  "Zorbex " +\n  "Works"];\n` }), "--deny", D],
    "tests/a.mjs:2: deny /zorbex[ _-]?works/ (joined string pieces)", "pieces joined across lines, reported where the match starts");
  // Pieces of a regex: escapes and brackets inside a piece must not stop the join.
  expectHit([tree({ "tests/a.mjs": `const R = new RegExp(["zor", "bex", "[ _-]?"].join(""));\n` }), "--deny", D], "tests/a.mjs:1: deny", "an array join with a bracketed regex piece");
  expectHit([tree({ "tests/a.mjs": `const R = new RegExp(["zor", "bex", "\\\\s*", "\\"x"].join(''));\n` }), "--deny", D], "tests/a.mjs:1: deny", "an array join with escaped regex pieces");
  expectHit([tree({ "tests/a.mjs": `const R = [\n  "zo",\n  "rbex",\n].join("");\n` }), "--deny", D], "tests/a.mjs:", "an array join over several lines with a trailing comma");
  expectHit([tree({ "tests/a.mjs": "const R = `zor${\"bex\\\\s*\"}`;\n" }), "--deny", D], "tests/a.mjs:1: deny", "a template piece that holds a regex escape");
  expectHit([tree({ "tests/a.mjs": `const R = new RegExp("zor" + "bex" + "\\\\s*");\n` }), "--deny", D], "tests/a.mjs:1: deny", "pieces joined next to a regex escape");
  expectPass([tree({ "tests/a.mjs": `const A = "zor" + n + "bex"; const B = ["zor", "bex"];\n` }), "--deny", D], "pieces that code does not join are not joined");
  const r = gate([tree({ "tests/a.mjs": `const N = "zorbex";\n` }), "--deny", D]);
  check(r.status === 1 && !/joined string pieces/.test(r.out), `a whole name is reported once, not again as joined pieces\n${r.out}`);
}

// ---- --zip: stored and deflated entries, nested .nupkg ----
const crcTable = Array.from({ length: 256 }, (_, i) => { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function zip(entries) {
  const locals = []; const central = []; let offset = 0;
  for (const [name, content, method = 8] of entries) {
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(content);
    const data = method === 8 ? zlib.deflateRawSync(raw) : raw;
    const nameBuf = Buffer.from(name);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc32(raw), 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(nameBuf.length, 26);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(crc32(raw), 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(offset, 42);
    locals.push(lh, nameBuf, data); central.push(ch, nameBuf);
    offset += lh.length + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}
const writeZip = (entries) => { const f = path.join(newDir("zip"), "Sample-1.0.0.zip"); fs.writeFileSync(f, zip(entries)); return f; };
const nupkg = (extra = []) => zip([
  ["content/Workflow.json", json({ step: { uiPathActivityTypeId: M.activityType, connectionResourceId: M.connection } })],
  ["content/entry-points.json", json({ entryPoints: [{ uniqueId: M.packedEntry }] }), 0],
  ["content/operate.json", json({ projectId: M.packedProject })],
  ...extra,
]);
const cleanZip = () => [
  [`files/${M.project}/Sample.Api.Proj.1.0.0.nupkg`, nupkg(), 0],
  ["resources/solution_folder/package/Proj.json", json({ resource: { projectKey: M.project, key: M.pkgKey } })],
  ["solutionMetadata.json", json({ spec: { projectKey: M.solution, packageVersionKey: M.packedVersion } })],
];
// Ids `uip solution pack` mints in the zip pass only at their own places.
M.packedEntry = id(); M.packedProject = id(); M.packedVersion = id();
expectPass([clean, "--zip", writeZip(cleanZip()), "--deny", DENY], "clean zip");
const zEmail = writeZip([...cleanZip().slice(0, 2), ["solutionMetadata.json", json({ version: "1.0.0", createdBy: EMAIL })]]);
expectHit([clean, "--zip", zEmail], "Sample-1.0.0.zip!solutionMetadata.json:3: email", "zip: email in solutionMetadata.json");
const zNested = writeZip([[`files/${M.project}/Sample.Api.Proj.1.0.0.nupkg`, nupkg([["content/operate.json", json({ owner: EMAIL })]])]]);
expectHit([clean, "--zip", zNested], `Sample-1.0.0.zip!files/${M.project}/Sample.Api.Proj.1.0.0.nupkg!content/operate.json:2: email`, "zip: email in a nested nupkg");
expectHit([clean, "--zip", writeZip([["content/x.json", json({ k: stray })]])], "!content/x.json:2: uuid", "zip: stray UUID");
expectHit([clean, "--zip", writeZip([...cleanZip(), ["content/y.json", json({ k: M.packedVersion.replace(/.$/, (c) => (c === "0" ? "1" : "0")) })]])],
  "!content/y.json:2: uuid", "zip: a near-copy of a packed id");
expectHit([clean, "--zip", writeZip([["content/agent.json", json({ projectId: id() })]])], "!content/agent.json:2: uuid", "zip: agent.json id the tree does not mint");
expectHit([clean, "--zip", writeZip([["solutionMetadata.json", json({ spec: { packageVersionKey: M.packedVersion, tenantKey: id() } })]])],
  "!solutionMetadata.json:4: uuid", "zip: stray UUID at an unminted key of solutionMetadata.json");
expectHit([clean, "--zip", writeZip([[`a/${DS}`, "x", 0]])], `!a/${DS}: .DS_Store file`, "zip: .DS_Store entry");
expectHit([clean, "--zip", writeZip([["notes.md", `${DENY_WORD}\n`]]), "--deny", DENY], `!notes.md:1: deny /${DENY_WORD}/`, "zip: deny word");
const notZip = path.join(newDir("zip"), "bad.zip"); fs.writeFileSync(notZip, "not a zip");
check(gate([clean, "--zip", notZip]).status === 2, "zip: unreadable file exits 2");

// ---- the committed release zip, release/<name>.zip, is scanned in a tree scan ----
{
  const zipBuf = fs.readFileSync(writeZip(cleanZip()));
  expectPass([tree({ "release/Sample-1.0.0.zip": zipBuf })], "release zip in the tree: pack-minted ids allowed inside it");
  expectHit([tree({ "release/Sample-1.0.0.zip": zipBuf, "README.md": `see ${M.packedVersion}\n` })], "README.md:1: uuid not minted",
    "a pack-minted id outside the release zip is still a hit");
  const leaky = fs.readFileSync(writeZip([...cleanZip(), ["notes.md", `${DENY_WORD} ${EMAIL}\n`]]));
  const r = expectHit([tree({ "release/Sample-1.0.0.zip": leaky }), "--deny", DENY], `release/Sample-1.0.0.zip!notes.md:1: deny /${DENY_WORD}/`, "deny word inside the release zip");
  check(r.out.includes("release/Sample-1.0.0.zip!notes.md:1: email"), `email inside the release zip\n${r.out}`);
  expectHit([tree({ "other/Sample-1.0.0.zip": zipBuf })], "uuid not minted", "a zip outside release/ gets no pack-minted ids");
}

// ---- the real tree passes the built-in rules ----
expectPass([root], "real public-edition tree");

if (failures) { console.error(`${failures} of ${checks} check(s) failed`); process.exit(1); }
console.log(`test-leak-gate: all ${checks} checks passed`);
