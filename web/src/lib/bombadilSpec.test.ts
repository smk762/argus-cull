// Bombadil's page extractor (web/bombadil/spec.ts) identifies tape frames. Each folder's
// pattern is a literal: a RegExp built from the folder argument is the non-literal-regexp finding.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEMO_ORIGIN, staysOnDemoOrigin } from "../../bombadil/origin";

const source = readFileSync(new URL("../../bombadil/spec.ts", import.meta.url), "utf8");

const patterns = {
  thumbs: /\/data-tape\/thumbs\/([0-9a-f]+)[-.]/,
  images: /\/data-tape\/images\/([0-9a-f]+)[-.]/,
  veils: /\/data-tape\/veils\/([0-9a-f]+)[-.]/,
} as const;

describe("bombadil click filter", () => {
  it("keeps only clicks that resolve to the served origin", () => {
    // The spec filters its clicks with the function tested here, and keeps no copy or string check of its own.
    expect(source).toContain('import { staysOnDemoOrigin } from "./origin.ts";');
    expect(source).toContain("return staysOnDemoOrigin(action.Click.fingerprint.href);");
    expect(source).not.toMatch(/function staysOnDemoOrigin|startsWith\("http/);
    expect(DEMO_ORIGIN).toBe("http://127.0.0.1:4173");
    expect(staysOnDemoOrigin(null)).toBe(true);
    expect(staysOnDemoOrigin("/docs")).toBe(true);
    expect(staysOnDemoOrigin("http://127.0.0.1:4173/photo")).toBe(true);
    expect(staysOnDemoOrigin("http://127.0.0.1:8101/scan")).toBe(false);
    expect(staysOnDemoOrigin("//evil.example/a")).toBe(false);
    expect(staysOnDemoOrigin("/\\evil.example")).toBe(false);
    expect(staysOnDemoOrigin("https://cull.dragonhound.dev/")).toBe(false);
  });
});

describe("bombadil frame ids", () => {
  it("matches tape paths with a literal pattern per folder", () => {
    expect(source).not.toContain("new RegExp");
    for (const [folder, pattern] of Object.entries(patterns)) {
      expect(source).toContain(pattern.toString());
      expect(pattern.exec(`/data-tape/${folder}/ab12cd-.jpg`)?.[1]).toBe("ab12cd");
      expect(pattern.exec(`/data-tape/${folder}/ab12cd.thumb.webp`)?.[1]).toBe("ab12cd");
      expect(pattern.exec(`/data-tape/other/ab12cd-.jpg`)).toBeNull();
    }
  });
});
