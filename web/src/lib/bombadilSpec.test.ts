// Bombadil's page extractor (web/bombadil/spec.ts) identifies tape frames. Each folder's
// pattern is a literal: a RegExp built from the folder argument is the non-literal-regexp finding.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = readFileSync(new URL("../../bombadil/spec.ts", import.meta.url), "utf8");

const patterns = {
  thumbs: /\/data-tape\/thumbs\/([0-9a-f]+)[-.]/,
  images: /\/data-tape\/images\/([0-9a-f]+)[-.]/,
  veils: /\/data-tape\/veils\/([0-9a-f]+)[-.]/,
} as const;

const DEMO_ORIGIN = "http://127.0.0.1:4173";

function staysOnDemoOrigin(href: string | null | undefined): boolean {
  if (!href) return true;
  try {
    return new URL(href, `${DEMO_ORIGIN}/`).origin === DEMO_ORIGIN;
  } catch {
    return false;
  }
}

describe("bombadil click filter", () => {
  it("keeps only clicks that resolve to the served origin", () => {
    expect(source).toContain('const DEMO_ORIGIN = "http://127.0.0.1:4173"');
    expect(source).not.toContain('startsWith("http://127.0.0.1:")');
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
