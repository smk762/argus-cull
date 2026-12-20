#!/usr/bin/env node
// Generates src/lib/generated/curator.ts from argus-curator's wire schema.
//
//   node scripts/wire-types.mjs           write the types from the committed schema
//   node scripts/wire-types.mjs --check   fail when they differ from it; reads no network
//
// curator publishes the schema at schema/curator-wire.schema.json (built with argus_cortex.wire).
// scripts/curator-docs.mjs --pull imports it, with the docs, at the commit sync/argus-curator.json
// records: cull has one curator pin, and this reads it only to name it in the banner. So a record
// moved without the types being regenerated fails --check too. After a move, fix what typecheck
// reports: src/lib/wire.ts and the types built on the generated ones in src/lib/types.ts.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { compile } from "json-schema-to-typescript";

const web = dirname(dirname(fileURLToPath(import.meta.url)));
const recordPath = join(dirname(web), "sync", "argus-curator.json");
const schemaPath = join(web, "schema", "curator-wire.schema.json");
const outputPath = join(web, "src", "lib", "generated", "curator.ts");

/**
 * Pydantic titles every property ("Rel Path"), which the compiler would turn into a named alias
 * per field. Only a model's own title should name a type.
 */
export function dropPropertyTitles(node) {
  if (Array.isArray(node)) return node.map(dropPropertyTitles);
  if (node === null || typeof node !== "object") return node;
  const out = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === "title" && typeof value === "string") continue;
    if (key === "default" || key === "enum" || key === "const") out[key] = value;
    else if (key === "properties" || key === "$defs") {
      // Here the keys are field and model names, one of which could be "title".
      out[key] = Object.fromEntries(Object.entries(value).map(([name, def]) => [name, dropPropertyTitles(def)]));
    } else out[key] = dropPropertyTitles(value);
  }
  return out;
}

/** Every model in the file, by name: nothing roots them, so nothing else would reach them. */
function rooted(schema) {
  const defs = dropPropertyTitles(schema.$defs);
  for (const [name, def] of Object.entries(defs)) def.title = name;
  return {
    title: "CuratorWire",
    type: "object",
    additionalProperties: false,
    properties: Object.fromEntries(Object.keys(defs).map((name) => [name, { $ref: `#/$defs/${name}` }])),
    $defs: defs,
  };
}

export async function generate(record, schemaText) {
  return compile(rooted(JSON.parse(schemaText)), "CuratorWire", {
    additionalProperties: false,
    bannerComment: [
      `// Generated from ${record.repo}@${record.commit.slice(0, 9)} (${record.version}) schema/curator-wire.schema.json.`,
      "// Do not edit: `make sync-curator` moves the pin, `npm run wire:types` regenerates.",
      "",
    ].join("\n"),
    format: true,
    style: { printWidth: 120 },
  });
}

async function main() {
  const [mode, ...rest] = process.argv.slice(2);
  if ((mode !== undefined && mode !== "--check") || rest.length > 0) {
    console.error("usage: wire-types.mjs [--check]");
    process.exit(2);
  }
  const generated = await generate(JSON.parse(await readFile(recordPath, "utf8")), await readFile(schemaPath, "utf8"));
  if (mode === undefined) {
    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(outputPath, generated);
    console.log("Wire types written.");
    return;
  }
  if ((await readFile(outputPath, "utf8").catch(() => null)) !== generated) {
    console.error("src/lib/generated/curator.ts does not match web/schema/ at the commit sync/argus-curator.json records; run `npm run wire:types`");
    process.exit(1);
  }
  console.log("wire types ok: generated from the recorded curator schema");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
