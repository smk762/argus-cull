// The curator docs importer (scripts/curator-docs.mjs): which images it fetches, and that --check gates them.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { blobAt, check, imagePaths, relativeImages } from "../../scripts/curator-docs.mjs";

const web = join(__dirname, "..", "..");
const repoRoot = dirname(web);

// The gate refuses to run in GitHub Actions without the private denylist. These tests bring their own terms, or none.
beforeAll(() => void vi.stubEnv("OPSEC_NO_DENYLIST", "1"));
afterAll(() => void vi.unstubAllEnvs());

describe("curator docs import", () => {
  it("reads only regular files from curator's commit: a link or a folder is refused, not imported as text", () => {
    const work = mkdtempSync(join(tmpdir(), "cull-blob-"));
    try {
      const git = (...args: string[]) => execFileSync("git", ["-C", work, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args]);
      git("init", "--quiet");
      mkdirSync(join(work, "docs"));
      writeFileSync(join(work, "docs", "cli.md"), "# CLI\n");
      symlinkSync("../../../etc/hostname", join(work, "docs", "gpu.md"));
      git("add", "-A");
      git("commit", "--quiet", "-m", "docs");
      const commit = git("rev-parse", "HEAD").toString().trim();
      expect(blobAt(work, commit, "docs/cli.md").toString()).toBe("# CLI\n");
      expect(() => blobAt(work, commit, "docs/gpu.md")).toThrow(/docs\/gpu\.md is not a regular file at [0-9a-f]{9} \(mode 120000\)/);
      expect(() => blobAt(work, commit, "docs")).toThrow(/not a regular file .*mode 040000/);
      expect(() => blobAt(work, commit, "docs/none.md")).toThrow(/no such path/);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it("keeps ../ and root-relative images for pull() to resolve as the page does, and drops remote ones", () => {
    const md = "![plot](../assets/plot.png) ![badge](https://img.example/b.svg) ![abs](/x.png) <img src='diagram.svg'>";
    expect(relativeImages(md)).toEqual(["../assets/plot.png", "/x.png", "diagram.svg"]);
  });

  it("keeps a reference image's definition target, but not a definition that names a page", () => {
    const md = "[![Diagram][d]][d] [CLI][cli] ![Flow][f]\n\n[d]: img/flow.png\n[cli]: docs/cli.md\n[f]: <img/f.svg> \"Flow\"\n[b]: https://img.example/b.svg\n";
    expect(relativeImages(md)).toEqual(["img/flow.png", "img/f.svg"]);
  });

  it("imports only image files as images, however a doc points at them", () => {
    expect(imagePaths({ "docs/cli.md": "![a](../assets/a.PNG?raw=1) <img src='b.svg'> ![out](../../x.yaml)", "README.md": "![a](assets/a.PNG)" })).toEqual(["assets/a.PNG", "docs/b.svg"]);
    for (const md of ["![](../CLAUDE.md)", '<img src="../deploy/hosts.yaml">', "![](../.env.example)", "![](/TODO)"]) {
      expect(() => imagePaths({ "docs/cli.md": md }), md).toThrow(/docs\/cli\.md shows .* which is not an image file/);
    }
  });

  it("refuses a committed file beside the images that is not one, which the opsec gate does not read", async () => {
    const imagesDir = join(web, "public", "docs", "curator");
    const made = [join(web, "public", "docs"), imagesDir].find((dir) => !existsSync(dir));
    const file = join(imagesDir, "zz-opsec-check.yaml");
    mkdirSync(imagesDir, { recursive: true });
    writeFileSync(file, "host: x\n");
    try {
      const record = JSON.parse(readFileSync(join(repoRoot, "sync", "argus-curator.json"), "utf8"));
      record.docs = { ...record.docs, [file.slice(repoRoot.length + 1)]: "0" };
      const problems: string[] = await check(record);
      expect(problems.filter((problem) => problem.includes("zz-opsec-check.yaml"))).toEqual(["web/public/docs/curator/zz-opsec-check.yaml is not an image file"]);
    } finally {
      rmSync(made ?? file, { recursive: true, force: true });
    }
  });

  it("holds the wire schema to the sync record", async () => {
    const record = JSON.parse(readFileSync(join(repoRoot, "sync", "argus-curator.json"), "utf8"));
    expect(record.docs).toHaveProperty(["web/schema/curator-wire.schema.json"]);
    delete record.docs["web/schema/curator-wire.schema.json"];
    const problems: string[] = await check(record);
    expect(problems.some((problem) => problem.startsWith("web/schema/curator-wire.schema.json is not in the sync record"))).toBe(true);
  });

  it("reads the JSON schema unescaped in the opsec gate, so an escape hides nothing", async () => {
    const file = join(web, "schema", "zz-opsec-check.json");
    const data = '{\n  "description": "Runs on\\n10.1.2.3 in the b\\u00fcro"\n}\n';
    const denylist = process.env.OPSEC_DENYLIST;
    process.env.OPSEC_DENYLIST = "b\u00fcro";
    writeFileSync(file, data);
    try {
      const record = JSON.parse(readFileSync(join(repoRoot, "sync", "argus-curator.json"), "utf8"));
      record.docs = { ...record.docs, [file.slice(repoRoot.length + 1)]: createHash("sha256").update(data).digest("hex") };
      const problems: string[] = await check(record);
      expect(problems.filter((problem) => problem.includes("zz-opsec-check.json"))).toEqual([
        "web/schema/zz-opsec-check.json:2: opsec: private-ip: 10.1.2.3",
        "web/schema/zz-opsec-check.json:2: opsec: denylist: denylist entry #1",
      ]);
    } finally {
      if (denylist === undefined) delete process.env.OPSEC_DENYLIST;
      else process.env.OPSEC_DENYLIST = denylist;
      rmSync(file, { force: true });
    }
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
        "web/public/docs/curator/zz-opsec-check.svg:1: opsec: home-path: /home/someone",
      ]);
    } finally {
      rmSync(made ?? svg, { recursive: true, force: true });
    }
  });
});
