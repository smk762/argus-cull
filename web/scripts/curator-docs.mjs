#!/usr/bin/env node
// argus-curator's docs and wire schema, imported at the commit sync/argus-curator.json records.
//
//   node scripts/curator-docs.mjs --pull [--source <git url or path>]   network: write the docs at the recorded commit
//   node scripts/curator-docs.mjs --check                               offline: the committed copies match the record
//
// The record is the one sync record for curator (scripts/record_fixture.py moves its commit and
// version with the fixture; `make sync-curator` then runs --pull), so the docs, the fixture and
// the curator compose builds are always one commit. Files land in web/content/curator/ (docs) and
// web/public/docs/curator/ (images they reference), each with a sha256 in the record's `docs`,
// which scripts/sync_check.py also checks. curator's wire schema lands in web/schema/ the same way, and
// scripts/wire-types.mjs generates src/lib/generated/curator.ts from it. web/content/curator/pin.json repeats the record's
// commit and version inside web/, which is all the web image is built from.
//
// Every fetched file goes through the opsec gate (argus-cortex's npm package) first. It fails closed: a
// hit writes nothing and is fixed in curator, never redacted here.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";

import { denylistFromEnv, opsecFindings } from "@dragonhound/argus-cortex/opsec";

const web = dirname(dirname(fileURLToPath(import.meta.url)));
const repoRoot = dirname(web);
const recordPath = join(repoRoot, "sync", "argus-curator.json");
const docsDir = join(web, "content", "curator");
const imagesDir = join(web, "public", "docs", "curator");
const pinPath = join(docsDir, "pin.json");
const schemaPath = join(web, "schema", "curator-wire.schema.json");
/** The models curator sends and takes, in its repo. Pulled with the docs, so the one commit covers both. */
const WIRE_SCHEMA = "schema/curator-wire.schema.json";

/**
 * The allowlist: curator's README and the docs/ pages Cull links to. Agent and planning files
 * (CLAUDE.md, AGENTS.md, TODO.md) and lab notebooks never go here.
 */
export const DOCS = [
  "README.md",
  "docs/scoring.md",
  "docs/face-attributes.md",
  "docs/scene-tags.md",
  "docs/garments.md",
  "docs/nudity.md",
  "docs/policy-check.md",
  "docs/moderation.md",
  "docs/prefilter.md",
  "docs/crops.md",
  "docs/sidecars.md",
  "docs/xmp.md",
  "docs/manifest.md",
  "docs/http-api.md",
  "docs/cli.md",
  "docs/gpu.md",
];

const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const rel = (path) => path.slice(repoRoot.length + 1);
const PIN_FIELDS = ["package", "repo", "branch", "commit", "version"];
const pinOf = (record) => Object.fromEntries(PIN_FIELDS.map((key) => [key, record[key]]));

/** A path that names an image file. Nothing else is imported as an image, whatever a doc points `![x](…)` or `<img>` at. */
const IMAGE_FILE = /\.(?:png|jpe?g|gif|svg|webp|avif)$/i;

/**
 * Images a doc references, as written (normalised): inline ones, `<img>` tags and the image-file targets of
 * reference definitions. Remote ones (badges) are dropped at render, never fetched. A `../` or root-relative
 * (`/assets/x.png`) source stays: pull() resolves it the way the page's render does (docs.ts imageSrc) and
 * only then drops what lands outside the repo, so `docs/x.md` can show `../assets/plot.png`.
 */
export function relativeImages(markdown) {
  const found = new Set();
  for (const match of markdown.matchAll(/!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g)) found.add(match[1]);
  for (const match of markdown.matchAll(/<img[^>]*\ssrc=["']([^"']+)["']/gi)) found.add(match[1]);
  for (const match of markdown.matchAll(/^ {0,3}\[[^\]]+\]:[ \t]*<?([^\s>]+)>?/gm)) {
    if (IMAGE_FILE.test(match[1].split(/[?#]/)[0])) found.add(match[1]);
  }
  return [...found]
    .filter((src) => !/^[a-z][a-z0-9+.-]*:|^\/\/|^#/i.test(src))
    .map((src) => posix.normalize(src.split(/[?#]/)[0]));
}

/** Where a doc's image source sits in the repo, as GitHub and docs.ts read it: a leading `/` is the repo root. */
const repoPath = (src, docPath) => posix.normalize(src.startsWith("/") ? src.replace(/^\/+/, "") || "." : posix.join(posix.dirname(docPath), src));

/**
 * The repo paths of the images *docs* reference. One that names no image file is refused: it would land in web/public/
 * past the allowlist, and past the opsec gate, which reads only docs and SVGs. One outside the repo is dropped.
 */
export function imagePaths(docs) {
  const paths = new Set();
  for (const [path, text] of Object.entries(docs)) {
    for (const src of relativeImages(text)) {
      const at = repoPath(src, path);
      if (at === "." || at === ".." || at.startsWith("../")) continue;
      if (!IMAGE_FILE.test(at)) throw new Error(`${path} shows ${src} as an image, which is not an image file; fix it in curator, nothing is written`);
      paths.add(at);
    }
  }
  return [...paths];
}

/** Images that are text, which the opsec gate can read: an SVG can name a host or a path in its markup or metadata. */
const isTextImage = (path) => /\.svg$/i.test(path);

/**
 * A file's text as the opsec gate reads it. JSON is read unescaped: in `"\n10.0.0.5"` the escape's `n` joins
 * the address and hides its word boundary, and `\u00e9` hides a letter of a denylisted term. An escaped line
 * break becomes a space, so a hit keeps its line in the file.
 */
const gateText = (path, text) =>
  path.endsWith(".json")
    ? text.replace(/\\(?:u([0-9a-f]{4})|(.))/gi, (_, hex, char) => (hex ? String.fromCharCode(parseInt(hex, 16)) : "nrtbf".includes(char) ? " " : char))
    : text;

function gateOrThrow(label, text) {
  const hits = opsecFindings(gateText(label, text), denylistFromEnv(process.env));
  if (hits.length === 0) return;
  const lines = hits.map((hit) => `  ${label}:${hit.line}: ${hit.rule}: ${hit.match}`);
  throw new Error(`opsec gate refused ${label}; fix it in curator, nothing is redacted here:\n${lines.join("\n")}`);
}

/**
 * A file's bytes at *commit* in the clone at *work*, refused unless it is a regular file there. `git show` prints
 * a symlink's target path, and a submodule's commit, as if that were the file: a doc that is a link in curator
 * would be imported as one line naming a path.
 */
export function blobAt(work, commit, path) {
  const git = (...args) => execFileSync("git", ["-C", work, ...args], { maxBuffer: 64 << 20 });
  const mode = git("ls-tree", commit, "--", path).toString().split(/\s/)[0];
  if (mode !== "100644" && mode !== "100755") {
    throw new Error(`${path} is not a regular file at ${commit.slice(0, 9)} (${mode ? `mode ${mode}` : "no such path"}); fix it in curator, nothing is written`);
  }
  return git("show", `${commit}:${path}`);
}

async function pull(record, source) {
  const work = await mkdtemp(join(tmpdir(), "curator-docs-"));
  try {
    execFileSync("git", ["clone", "--quiet", "--filter=blob:none", "--no-checkout", "--branch", record.branch, source ?? `https://github.com/${record.repo}.git`, work], { stdio: "inherit" });
    const show = (path) => blobAt(work, record.commit, path);
    // Gate everything first, so a refusal writes nothing.
    const docs = Object.fromEntries(DOCS.map((path) => [path, show(path).toString()]));
    for (const [path, text] of Object.entries(docs)) gateOrThrow(path, text);
    const schema = show(WIRE_SCHEMA).toString();
    gateOrThrow(WIRE_SCHEMA, schema);
    const images = Object.fromEntries(imagePaths(docs).map((at) => [at, show(at)]));
    for (const [path, data] of Object.entries(images)) if (isTextImage(path)) gateOrThrow(path, data.toString());

    await rm(docsDir, { recursive: true, force: true });
    await rm(imagesDir, { recursive: true, force: true });
    const hashes = {};
    for (const [dir, files] of [
      [docsDir, docs],
      [imagesDir, images],
    ]) {
      for (const [path, data] of Object.entries(files)) {
        const out = join(dir, path);
        await mkdir(dirname(out), { recursive: true });
        await writeFile(out, data);
        hashes[rel(out)] = sha256(data);
      }
    }
    await mkdir(dirname(schemaPath), { recursive: true });
    await writeFile(schemaPath, schema);
    hashes[rel(schemaPath)] = sha256(schema);
    await writeFile(pinPath, `${JSON.stringify(pinOf(record), null, 2)}\n`);
    return Object.fromEntries(Object.entries(hashes).sort(([a], [b]) => a.localeCompare(b)));
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

async function listFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true }).catch(() => []);
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

/** Every disagreement between the committed copies and the sync record. Reads no network. */
export async function check(record) {
  const problems = [];
  const listed = record.docs ?? {};
  const pin = JSON.parse(await readFile(pinPath, "utf8").catch(() => "{}"));
  for (const key of PIN_FIELDS) {
    if (pin[key] !== record[key]) problems.push(`${rel(pinPath)} says ${key} ${pin[key] ?? "(none)"}, the sync record says ${record[key]}; run \`npm run docs:pull\``);
  }
  for (const path of DOCS) {
    if (!(rel(join(docsDir, path)) in listed)) problems.push(`${path} is on the allowlist but not in the sync record; run \`npm run docs:pull\``);
  }
  if (!(rel(schemaPath) in listed)) problems.push(`${rel(schemaPath)} is not in the sync record; run \`npm run docs:pull\``);
  for (const file of [...(await listFiles(docsDir)), ...(await listFiles(imagesDir)), ...(await listFiles(dirname(schemaPath)))]) {
    if (file === pinPath) continue;
    if (file.startsWith(`${imagesDir}/`) && !IMAGE_FILE.test(file)) problems.push(`${rel(file)} is not an image file`);
    if (!(rel(file) in listed)) problems.push(`${rel(file)} is not in the sync record`);
    else if (file.endsWith(".md") || file.endsWith(".json") || isTextImage(file)) {
      for (const hit of opsecFindings(gateText(file, await readFile(file, "utf8")), denylistFromEnv(process.env))) problems.push(`${rel(file)}:${hit.line}: opsec: ${hit.rule}: ${hit.match}`);
    }
  }
  // Hashes and missing files: scripts/sync_check.py, which make check runs beside this.
  return problems;
}

async function main() {
  const args = process.argv.slice(2);
  const sourceAt = args.indexOf("--source");
  const source = sourceAt >= 0 ? args[sourceAt + 1] : undefined;
  const record = JSON.parse(await readFile(recordPath, "utf8"));
  if (args.includes("--pull")) {
    record.docs = await pull(record, source);
    await writeFile(recordPath, `${JSON.stringify(record, null, 2)}\n`);
    console.log(`Wrote ${Object.keys(record.docs).length} files from ${record.repo}@${record.commit.slice(0, 9)} (${record.version}).`);
    return;
  }
  if (args.includes("--check")) {
    const problems = await check(record);
    if (problems.length > 0) {
      console.error(`curator docs check failed:\n- ${problems.join("\n- ")}`);
      process.exit(1);
    }
    console.log(`curator docs ok: ${Object.keys(record.docs ?? {}).length} files at ${record.commit.slice(0, 9)}, opsec clean`);
    return;
  }
  console.error("usage: curator-docs.mjs --pull [--source <git url or path>] | --check");
  process.exit(2);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
