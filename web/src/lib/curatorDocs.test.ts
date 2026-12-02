// The curator docs importer (scripts/curator-docs.mjs): which images it fetches, and that --check gates them.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";

import { check, relativeImages } from "../../scripts/curator-docs.mjs";

const web = join(__dirname, "..", "..");
const repoRoot = dirname(web);

describe("curator docs import", () => {
  it("keeps a ../ image for pull() to resolve against the page, and drops remote and absolute ones", () => {
    const md = "![plot](../assets/plot.png) ![badge](https://img.example/b.svg) ![abs](/x.png) <img src='diagram.svg'>";
    expect(relativeImages(md)).toEqual(["../assets/plot.png", "diagram.svg"]);
  });

  it("runs the opsec gate over a committed SVG in --check", async () => {
    const imagesDir = join(web, "public", "docs", "curator");
    // Remove what the test made: the topmost folder it had to create, else just the file.
    const made = [join(web, "public", "docs"), imagesDir].find((dir) => !existsSync(dir));
    const svg = join(imagesDir, "zz-opsec-check.svg");
    const data = '<svg xmlns="http://www.w3.org/2000/svg"><!-- drawn in /home/someone/plots --></svg>';
    mkdirSync(imagesDir, { recursive: true });
    writeFileSync(svg, data);
    try {
      const record = JSON.parse(readFileSync(join(repoRoot, "sync", "argus-curator.json"), "utf8"));
      record.docs = { ...record.docs, [svg.slice(repoRoot.length + 1)]: createHash("sha256").update(data).digest("hex") };
      const problems: string[] = await check(record);
      expect(problems.filter((problem) => problem.includes("zz-opsec-check.svg"))).toEqual([
        "web/public/docs/curator/zz-opsec-check.svg:1: opsec: home directory path: /home/someone",
      ]);
    } finally {
      rmSync(made ?? svg, { recursive: true, force: true });
    }
  });
});
