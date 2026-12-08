#!/usr/bin/env node
// Leak gate: the last check before this tree, or its release zip, goes public.
//
//   node scripts/leak-gate.mjs <tree> [--deny <file>]               scan the tree
//   node scripts/leak-gate.mjs <tree> --zip <file> [--deny <file>]  scan the zip; <tree> supplies the allow set
//   node scripts/leak-gate.mjs --check-deny <file>                   run the examples the deny list carries
//
// Exit 0 when clean, 1 with one `file:line: rule` line per hit, 2 when it cannot run.
//
// Rules, applied to every text line (and to every path):
//   email      an email address. OData annotations such as `Robot@odata.navigationLink` are not addresses.
//   org url    `cloud|alpha|staging.uipath.com/<segment>` where the segment is not a placeholder
//              (`<org>`, `{org}`, `${org}`) and not `draft` (the entry-point `$schema` URL).
//   uuid       a UUID that is not in the allow set (below). The nil UUID is allowed: it names nothing.
//   .DS_Store  a Finder metadata file.
//   binary     a file with a NUL byte that is not an image and not a zip (zips, .nupkg included, are read).
//   deny       a line of the --deny file: one case-insensitive regular expression per line, `#` starts a
//              comment line, and `pattern    except: path, path` lets the pattern stand in those paths.
//              Each pattern is also tested on the text with line breaks collapsed to spaces, and on that
//              text with string pieces joined, so a name split in code is caught too: "ab" + "cd" (any
//              quote, across lines), `a${"b"}c`, and ["ab", "cd"].join("").
//   slots      an id-reference slot that does not point at the id kind it must (see below).
//
// Every UUID must be one of these ids, which the tree mints or derives (nothing is hard-coded, and every path
// is anchored to the tree root, so a copy under tests/ or a subfolder mints nothing):
//   roots     <root>/*.uipx SolutionId and Projects[].Id; the `resource.key` of each package and process
//             descriptor (resources/solution_folder/package/<n>.json, .../process/<type>/<n>.json);
//             <project>/agent.json projectId, for a <project> the .uipx lists;
//   derived   CONNECTION_KEY and DOCS_MCP_KEY exported by scripts/generate-tools.mjs; tools/workflow.template.json
//             uiPathActivityTypeId (a connector product constant); the folder key `uip solution` gives
//             solution_folder (SHA-256 of the name, read as a .NET Guid); for each .uipx project, the entry-point
//             id and its tool-resource ids, computed with the generator's name-based functions;
//   fixtures  scripts/leak-gate.allow: synthetic test ids, `<uuid>  only: path-prefix, ...`.
// The same file may list a public email address the same way, `<address>  only: path-prefix, ...`, for a
// published contact such as a code-of-conduct address; every other address is a hit.
// Slots that refer to ids are checked, not trusted: a descriptor's projectKey must be a .uipx project id, its
// spec.package.key a package-descriptor key, its spec.entryPointUniqueId an entry-point id; a resource.json
// referenceKey must be a process-descriptor key; a connection descriptor's resource.key must be CONNECTION_KEY; an MCP server descriptor's
// resource.key, and an agent resource's solutionProperties.resourceKey, must be DOCS_MCP_KEY.
// With --zip, the ids `uip solution pack` mints are added from their own places only: content/entry-points.json
// uniqueId and content/operate.json projectId inside each top-level .nupkg, and the top-level
// solutionMetadata.json spec.packageVersionKey. Every other id in the zip must be one the tree mints. A tree scan
// reads the committed release zip, release/<name>.zip, the same way: its pack-minted ids count inside it only.
//
// Files: a walk of the tree that applies only the tree's own .gitignore (the one that ships with it), so a file
// another .gitignore (say, an enclosing repo's) would hide is still scanned. Node stdlib only.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { entryPointId, REPORT_DIR, reportToolResourceId, toolResourceId } from "./generate-tools.mjs";

// Lookarounds, not \b: "_" is a word character, so \b would miss Proj_<uuid>.
const UUID = /(?<![0-9a-z])[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?![0-9a-z])/gi;
const IS_EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;
const IS_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NIL = /^0{8}-0{4}-0{4}-0{4}-0{12}$/;
const EMAIL = /[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g;
const ORG_URL = /\b((?:cloud|alpha|staging)\.uipath\.com)\/([^/\s"'`)\]\\?#]+)/gi;
const ORG_OK = /^(?:<[^<>]+>|\{[^{}]+\}|\$\{[^{}]+\}|draft)$/i;
const IMAGE = /\.(?:png|jpe?g|gif|ico|webp)$/i;
const ALLOW_FILE = "scripts/leak-gate.allow";
const RELEASE_ZIP = /^release\/[^/]+\.zip$/;

class GateError extends Error {}

// ---- the deny list ----
export function readDeny(file) {
  if (!fs.existsSync(file)) throw new GateError(`deny list not found: ${file}`);
  return fs.readFileSync(file, "utf8").split("\n").map((l, i) => [l.trim(), i + 1]).filter(([l]) => l && !l.startsWith("#")).map(([line, no]) => {
    const [text, rest] = line.split(/\s+except:\s*/);
    try {
      return { text, re: new RegExp(text, "i"), all: new RegExp(text, "gi"), except: rest ? rest.split(",").map((p) => p.trim()).filter(Boolean) : [] };
    } catch (e) {
      throw new GateError(`${file}:${no}: not a regular expression: ${e.message}`);
    }
  });
}

// ---- the allow set ----
const folderKeyOf = (name) => {
  const sha = crypto.createHash("sha256").update(name, "utf8").digest();
  const h = (i) => sha[i].toString(16).padStart(2, "0");
  return [h(3) + h(2) + h(1) + h(0), h(5) + h(4), h(7) + h(6), h(8) + h(9), [10, 11, 12, 13, 14, 15].map(h).join("")].join("-");
};
const parseJson = (text) => { try { return JSON.parse(text); } catch { return undefined; } };
const at = (obj, ...keys) => keys.reduce((o, k) => (o && typeof o === "object" ? o[k] : undefined), obj);
const lc = (v) => (typeof v === "string" && IS_UUID.test(v) ? v.toLowerCase() : null);
const escape = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// The line of `"<last key>": "value"` in a JSON text, after the earlier keys of the path (1 when not found).
const lineOf = (text, keys, value) => {
  let from = 0;
  for (const k of keys.slice(0, -1)) { const i = text.indexOf(`"${k}"`, from); if (i >= 0) from = i; }
  const i = text.slice(from).search(new RegExp(`"${escape(keys.at(-1))}"\\s*:\\s*"${escape(value)}"`, "i"));
  return i < 0 ? 1 : text.slice(0, from + i).split("\n").length;
};
const DESCRIPTOR = /^resources\/solution_folder\/(package|process\/[^/]+|connection\/[^/]+|mcpServer\/[^/]+)\/[^/]+\.json$/;

function readAllowFile(root) {
  const scoped = new Map();
  const file = path.join(root, ALLOW_FILE);
  if (!fs.existsSync(file)) return scoped;
  fs.readFileSync(file, "utf8").split("\n").forEach((raw, i) => {
    const line = raw.replace(/#.*/, "").trim();
    if (!line) return;
    const m = line.match(/^(\S+)(?:\s+only:\s*(.+))?$/);
    if (!m || !(IS_UUID.test(m[1]) || IS_EMAIL.test(m[1]))) throw new GateError(`${ALLOW_FILE}:${i + 1}: expected "<uuid or email>  only: path-prefix, ..."`);
    const only = m[2] ? m[2].split(",").map((p) => p.trim()).filter(Boolean) : [];
    if (IS_EMAIL.test(m[1]) && !only.length) throw new GateError(`${ALLOW_FILE}:${i + 1}: an email address needs "only: path-prefix, ..."`);
    scoped.set(m[1].toLowerCase(), only);
  });
  return scoped;
}

class Allow {
  constructor() { this.ids = new Set([folderKeyOf("solution_folder")]); this.scoped = new Map(); }
  add(...values) { for (const v of values.flat()) if (lc(v)) this.ids.add(lc(v)); }
  has(id, rel) {
    const k = id.toLowerCase();
    if (NIL.test(k) || this.ids.has(k)) return true;
    const only = this.scoped.get(k);
    return !!only && (only.length === 0 || rel === ALLOW_FILE || only.some((p) => rel.startsWith(p)));
  }
}

// Builds the allow set from the tree's text files (rel -> text) and returns the slot-check hits.
function buildAllow(texts, root) {
  const allow = new Allow();
  allow.scoped = readAllowFile(root);
  const slots = [];
  const json = new Map();
  for (const [rel, text] of texts) if (/\.(?:json|uipx)$/.test(rel)) { const j = parseJson(text); if (j !== undefined) json.set(rel, j); }
  // roots
  const projectIds = new Set();
  const projectDirs = new Set();
  for (const [rel, j] of json) {
    if (!/^[^/]+\.uipx$/.test(rel)) continue;
    allow.add(j.SolutionId);
    for (const p of Array.isArray(j.Projects) ? j.Projects : []) {
      if (lc(p && p.Id)) { allow.add(p.Id); projectIds.add(lc(p.Id)); }
      const dir = typeof (p && p.ProjectRelativePath) === "string" ? path.posix.dirname(p.ProjectRelativePath) : "";
      if (dir && !dir.includes("/") && dir !== ".") projectDirs.add(dir);
    }
  }
  const packageKeys = new Set();
  const processKeys = new Set();
  for (const [rel, j] of json) {
    const m = rel.match(DESCRIPTOR);
    if (!m || m[1].startsWith("connection") || m[1].startsWith("mcpServer")) continue;
    const k = lc(at(j, "resource", "key"));
    if (k) { allow.add(k); (m[1] === "package" ? packageKeys : processKeys).add(k); }
  }
  for (const dir of projectDirs) allow.add(at(json.get(`${dir}/agent.json`), "projectId"));
  // derived
  const genText = texts.get("scripts/generate-tools.mjs");
  const connectionKey = lc(genText && (genText.match(/export const CONNECTION_KEY = "([^"]+)"/) || [])[1]);
  allow.add(connectionKey);
  const mcpKey = lc(genText && (genText.match(/export const DOCS_MCP_KEY = "([^"]+)"/) || [])[1]);
  allow.add(mcpKey);
  const walk = (o) => {
    if (!o || typeof o !== "object") return;
    for (const [k, v] of Object.entries(o)) if (k === "uiPathActivityTypeId") allow.add(v); else walk(v);
  };
  walk(json.get("tools/workflow.template.json"));
  const entryIds = new Set();
  for (const dir of projectDirs) {
    if (texts.has(`${dir}/entry-points.json`)) { entryIds.add(entryPointId(dir)); allow.add(entryPointId(dir)); }
    for (const rel of texts.keys()) {
      const m = rel.match(/^([^/]+)\/resources\/([^/]+)\/resource\.json$/);
      if (m && m[1] === dir) allow.add(dir === REPORT_DIR ? reportToolResourceId(m[2]) : toolResourceId(m[2]));
    }
  }
  // slots that refer to ids
  const slot = (rel, key, value, ok, rule) => { if (lc(value) && !ok(lc(value))) slots.push([`${rel}:${lineOf(texts.get(rel), key, value)}`, rule]); };
  for (const [rel, j] of json) {
    const m = rel.match(DESCRIPTOR);
    if (m && m[1].startsWith("connection")) {
      slot(rel, ["resource", "key"], at(j, "resource", "key"), (v) => v === connectionKey, "connection descriptor key is not CONNECTION_KEY");
    } else if (m && m[1].startsWith("mcpServer")) {
      slot(rel, ["resource", "key"], at(j, "resource", "key"), (v) => v === mcpKey, "MCP server descriptor key is not DOCS_MCP_KEY");
    } else if (m) {
      slot(rel, ["projectKey"], at(j, "resource", "projectKey"), (v) => projectIds.has(v), "projectKey is not a .uipx project id");
      slot(rel, ["spec", "package", "key"], at(j, "resource", "spec", "package", "key"), (v) => packageKeys.has(v), "spec.package.key is not a package-descriptor key");
      slot(rel, ["entryPointUniqueId"], at(j, "resource", "spec", "entryPointUniqueId"), (v) => entryIds.has(v), "entryPointUniqueId is not an entry-point id");
    }
    if (/^[^/]+\/resources\/[^/]+\/resource\.json$/.test(rel)) {
      slot(rel, ["referenceKey"], j.referenceKey, (v) => processKeys.has(v), "referenceKey is not a process-descriptor key");
      slot(rel, ["resourceKey"], at(j, "solutionProperties", "resourceKey"), (v) => v === mcpKey, "MCP resource key is not DOCS_MCP_KEY");
    }
  }
  return { allow, slots };
}

// Adds the ids `uip solution pack` mints in the release zip, from their own places only.
function addPackMinted(allow, buf) {
  for (const e of readZip(buf)) {
    if (!e.data) continue;
    if (e.name === "solutionMetadata.json") allow.add(at(parseJson(e.data.toString("utf8")), "spec", "packageVersionKey"));
    if (!/^[^/]+\/[^/]+\/[^/]+\.nupkg$/.test(e.name) || !isZip(e.data)) continue;
    let inner = [];
    try { inner = readZip(e.data); } catch { continue; }
    for (const f of inner) {
      if (!f.data) continue;
      if (f.name === "content/operate.json") allow.add(at(parseJson(f.data.toString("utf8")), "projectId"));
      if (f.name === "content/entry-points.json") {
        const eps = at(parseJson(f.data.toString("utf8")), "entryPoints");
        allow.add((Array.isArray(eps) ? eps : []).map((x) => x && x.uniqueId));
      }
    }
  }
}

// ---- the files of a tree ----
function ignoreRules(root) {
  const file = path.join(root, ".gitignore");
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#")).map((p) => {
    if (p.startsWith("!")) throw new GateError(`.gitignore: negated pattern ${p} is not supported`);
    const dirOnly = p.endsWith("/");
    let body = p.replace(/\/+$/, "");
    const anchored = body.includes("/");
    body = body.replace(/^\//, "");
    const src = body.split("**").map((part) => part.split("*").map((s) => s.split("?").map((t) => t.replace(/[.+^${}()|[\]\\]/g, "\\$&")).join("[^/]")).join("[^/]*")).join(".*");
    return { dirOnly, anchored, re: new RegExp(`^${src}$`) };
  });
}

function walkFiles(root) {
  const rules = ignoreRules(root);
  const ignored = (rel, isDir) => rules.some((r) => (!r.dirOnly || isDir) && (r.anchored ? r.re.test(rel) : r.re.test(path.posix.basename(rel))));
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = dir ? `${dir}/${e.name}` : e.name;
      if (e.name === ".git" && e.isDirectory()) continue;
      if (ignored(rel, e.isDirectory())) continue;
      if (e.isDirectory()) walk(rel); else out.push(rel);
    }
  };
  walk("");
  return out.sort();
}

// ---- zips ----
export function readZip(buf) {
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new GateError("not a zip: no end-of-central-directory record");
  const count = buf.readUInt16LE(end + 10);
  const cdOffset = buf.readUInt32LE(end + 16);
  if (count === 0xffff || cdOffset === 0xffffffff) throw new GateError("zip64 archives are not supported");
  const entries = [];
  let p = cdOffset;
  for (let k = 0; k < count; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new GateError(`bad central-directory entry ${k}`);
    const flags = buf.readUInt16LE(p + 8);
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28);
    const elen = buf.readUInt16LE(p + 30);
    const clen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nlen);
    p += 46 + nlen + elen + clen;
    if (buf.readUInt32LE(local) !== 0x04034b50) throw new GateError(`bad local header for ${name}`);
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const raw = buf.subarray(start, start + csize);
    let data = null;
    let problem = null;
    if (name.endsWith("/")) data = Buffer.alloc(0);
    else if (flags & 1) problem = "encrypted zip entry not scanned";
    else if (method === 0) data = raw;
    else if (method === 8) {
      try { data = zlib.inflateRawSync(raw); } catch (e) { problem = `zip entry not readable: ${e.message}`; }
    } else problem = `zip entry method ${method} not scanned`;
    entries.push({ name, data, problem });
  }
  return entries;
}

// ---- scanning ----
// String pieces joined as code joins them: the text with `"a" + "b"` (any quotes), `${"b"}` inside a template
// and `["a", "b"].join("")` replaced by their joined text. Returns the text and, per character, its index in
// the input, so a match can be placed.
const CONCAT = /["'`]\s*\+\s*["'`]/g;
// A string literal's body may hold escapes (`\\s`, `\\"`) and brackets (`[ _-]?`), as a piece of a regex does.
const TEMPLATE_PIECE = /\$\{\s*(["'])((?:\\.|(?!\1)[^\\\n])*)\1\s*\}/g;
const STRING_LITERAL = "(?:\"(?:\\\\.|[^\"\\\\\\n])*\"|'(?:\\\\.|[^'\\\\\\n])*'|`(?:\\\\.|[^`\\\\])*`)";
const EMPTY_STRING = "(?:\"\"|''|``)";
const ARRAY_JOIN = new RegExp("\\[((?:\\s*" + STRING_LITERAL + "\\s*,?)+\\s*)\\]\\s*\\.join\\(\\s*" + EMPTY_STRING + "\\s*\\)", "g");
const ARRAY_SEP = /["'`]\s*,\s*["'`]/g;
export function joinPieces(text) {
  const edits = []; // [start, end, keepFrom, keepTo]: drop text[start, end) except text[keepFrom, keepTo)
  for (const m of text.matchAll(CONCAT)) edits.push([m.index, m.index + m[0].length, 0, 0]);
  for (const m of text.matchAll(TEMPLATE_PIECE)) {
    const from = m.index + m[0].indexOf(m[1]) + 1;
    edits.push([m.index, m.index + m[0].length, from, from + m[2].length]);
  }
  for (const m of text.matchAll(ARRAY_JOIN)) {
    const inner = m.index + 1;
    for (const s of m[1].matchAll(ARRAY_SEP)) edits.push([inner + s.index, inner + s.index + s[0].length, 0, 0]);
  }
  edits.sort((a, b) => a[0] - b[0]);
  let out = "";
  const map = [];
  let at = 0;
  for (const [start, end, keepFrom, keepTo] of edits) {
    if (start < at) continue; // overlaps an earlier edit
    for (let i = at; i < start; i++) { out += text[i]; map.push(i); }
    for (let i = keepFrom; i < keepTo; i++) { out += text[i]; map.push(i); }
    at = end;
  }
  for (let i = at; i < text.length; i++) { out += text[i]; map.push(i); }
  return { out, map, joined: edits.length > 0 };
}

function scanText(where, rel, text, ctx) {
  text.split("\n").forEach((line, i) => {
    const at = `${where}:${i + 1}`;
    for (const m of line.matchAll(EMAIL)) if (!/^odata\./i.test(m[1]) && !ctx.allow.has(m[0], rel)) { ctx.hit(at, "email"); break; }
    for (const m of line.matchAll(ORG_URL)) if (!ORG_OK.test(m[2])) ctx.hit(at, `org url ${m[1].toLowerCase()}/${m[2]}`);
    for (const m of line.matchAll(UUID)) if (!ctx.allow.has(m[0], rel)) ctx.hit(at, `uuid not minted by the tree: ${m[0]}`);
    for (const d of ctx.deny) if (!d.except.includes(rel) && d.re.test(line)) ctx.hit(at, `deny /${d.text}/`);
  });
  if (!ctx.deny.length) return;
  // Again with line breaks collapsed to spaces, for a name wrapped across lines; a match that spans
  // lines is reported at the line where it starts.
  const lines = text.split("\n");
  const starts = [];
  let joined = "";
  for (const l of lines) { starts.push(joined.length); joined += l.trim() + " "; }
  const lineAt = (i) => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= i) lo = mid; else hi = mid - 1; } return lo; };
  for (const d of ctx.deny) {
    if (d.except.includes(rel)) continue;
    for (const m of joined.matchAll(d.all)) {
      if (!m[0]) continue;
      const first = lineAt(m.index);
      if (lineAt(m.index + m[0].length - 1) !== first) ctx.hit(`${where}:${first + 1}`, `deny /${d.text}/ (across lines)`);
    }
  }
  // Again with string pieces joined. Only a match that spans a join is reported here: the rest were seen above.
  const pieces = joinPieces(joined);
  if (!pieces.joined) return;
  for (const d of ctx.deny) {
    if (d.except.includes(rel)) continue;
    for (const m of pieces.out.matchAll(d.all)) {
      if (!m[0]) continue;
      const start = pieces.map[m.index];
      const end = pieces.map[m.index + m[0].length - 1];
      if (end - start + 1 !== m[0].length) ctx.hit(`${where}:${lineAt(start) + 1}`, `deny /${d.text}/ (joined string pieces)`);
    }
  }
}

function scanPath(where, rel, ctx) {
  if (path.posix.basename(rel) === ".DS_Store") ctx.hit(where, ".DS_Store file");
  for (const m of rel.matchAll(UUID)) if (!ctx.allow.has(m[0], rel)) ctx.hit(where, `uuid not minted by the tree: ${m[0]}`);
  for (const d of ctx.deny) if (!d.except.includes(rel) && d.re.test(rel)) ctx.hit(where, `deny /${d.text}/`);
}

const isZip = (buf) => buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50;

function scanBlob(where, rel, buf, ctx) {
  ctx.files++;
  scanPath(where, rel, ctx);
  if (isZip(buf)) {
    let entries;
    try { entries = readZip(buf); } catch (e) { ctx.hit(where, `zip not readable: ${e.message}`); return; }
    for (const e of entries) {
      const inner = `${where}!${e.name}`;
      if (e.problem) { ctx.files++; scanPath(inner, e.name, ctx); ctx.hit(inner, e.problem); continue; }
      if (!e.name.endsWith("/")) scanBlob(inner, e.name, e.data, ctx);
      else scanPath(inner, e.name, ctx);
    }
    return;
  }
  if (buf.includes(0)) {
    if (!IMAGE.test(rel)) ctx.hit(where, "binary file not scanned");
    return;
  }
  scanText(where, rel, buf.toString("utf8"), ctx);
}

export function scan({ tree, deny = [], zip = null }) {
  if (!fs.existsSync(tree) || !fs.statSync(tree).isDirectory()) throw new GateError(`tree not found: ${tree}`);
  const blobs = [];
  for (const rel of walkFiles(tree)) {
    const abs = path.join(tree, rel);
    const link = fs.lstatSync(abs).isSymbolicLink();
    blobs.push({ rel, link, buf: link ? null : fs.readFileSync(abs) });
  }
  const texts = new Map(blobs.filter((b) => b.buf && !b.buf.includes(0)).map((b) => [b.rel, b.buf.toString("utf8")]));
  const { allow, slots } = buildAllow(texts, tree);
  const hits = [];
  const ctx = { allow, deny, files: 0, hit: (where, rule) => hits.push(`${where}: ${rule}`) };
  if (zip) {
    if (!fs.existsSync(zip)) throw new GateError(`zip not found: ${zip}`);
    const buf = fs.readFileSync(zip);
    if (!isZip(buf)) throw new GateError(`not a zip: ${zip}`);
    addPackMinted(allow, buf); // throws GateError when the archive itself is unreadable
    scanBlob(path.basename(zip), "", buf, ctx);
  } else {
    for (const [where, rule] of slots) ctx.hit(where, rule);
    for (const b of blobs) {
      if (b.link) { ctx.files++; scanPath(b.rel, b.rel, ctx); ctx.hit(b.rel, "symbolic link"); continue; }
      if (RELEASE_ZIP.test(b.rel) && isZip(b.buf)) {
        // The committed release zip: the ids `uip solution pack` minted are allowed inside it only.
        const inZip = new Allow();
        inZip.ids = new Set(allow.ids);
        inZip.scoped = allow.scoped;
        try { addPackMinted(inZip, b.buf); } catch (e) { ctx.files++; ctx.hit(b.rel, `zip not readable: ${e.message}`); continue; }
        ctx.allow = inZip;
        scanBlob(b.rel, b.rel, b.buf, ctx);
        ctx.allow = allow;
        continue;
      }
      scanBlob(b.rel, b.rel, b.buf, ctx);
    }
  }
  return { hits, files: ctx.files };
}

// Runs the examples a deny list carries in its comments: "#! hit: <text>" must match a pattern, "#! pass: <text>"
// must match none. "\n" in the text is a line break, so wrapped names can be checked too.
export function checkDeny(file) {
  const deny = readDeny(file);
  const problems = [];
  let examples = 0;
  fs.readFileSync(file, "utf8").split("\n").forEach((line, i) => {
    const m = line.match(/^#!\s*(hit|pass):\s?(.*)$/);
    if (!m) return;
    examples++;
    const found = [];
    scanText("x", "x", m[2].replace(/\\n/g, "\n"), { allow: new Allow(), deny, hit: (w, rule) => { if (rule.startsWith("deny")) found.push(rule); } });
    if (m[1] === "hit" && !found.length) problems.push(`${file}:${i + 1}: expected a hit, found none`);
    if (m[1] === "pass" && found.length) problems.push(`${file}:${i + 1}: expected no hit, found ${found.join(", ")}`);
  });
  return { problems, examples };
}

function main(argv) {
  let tree = null;
  let denyFile = null;
  let zip = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--check-deny") {
      const { problems, examples } = checkDeny(argv[++i] || "");
      for (const p of problems) console.log(p);
      console.log(`leak-gate: deny-list examples ${problems.length ? `failed (${problems.length} of ${examples})` : `all passed (${examples})`}`);
      return problems.length ? 1 : 0;
    }
    if (a === "--deny") denyFile = argv[++i];
    else if (a === "--zip") zip = argv[++i];
    else if (a.startsWith("--")) throw new GateError(`unknown option ${a}`);
    else if (tree === null) tree = a;
    else throw new GateError(`unexpected argument ${a}`);
  }
  if (!tree) throw new GateError("usage: leak-gate.mjs <tree> [--deny <file>] [--zip <file>]");
  if ((argv.includes("--deny") && !denyFile) || (argv.includes("--zip") && !zip)) throw new GateError("--deny and --zip take a file");
  const deny = denyFile ? readDeny(denyFile) : [];
  const { hits, files } = scan({ tree, deny, zip });
  const what = zip ? path.basename(zip) : tree;
  if (hits.length) {
    for (const h of hits) console.log(h);
    console.log(`leak-gate: ${hits.length} hit(s) in ${what} (${files} files scanned${deny.length ? `, ${deny.length} deny patterns` : ", no deny list"})`);
    return 1;
  }
  console.log(`leak-gate: clean, ${what} (${files} files scanned${deny.length ? `, ${deny.length} deny patterns` : ", no deny list"})`);
  return 0;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    process.exit(main(process.argv.slice(2)));
  } catch (e) {
    // Exit 2, not 1, on any failure to run: 1 means "hits found".
    console.error(`leak-gate: ${e instanceof GateError ? e.message : e.stack}`);
    process.exit(2);
  }
}
