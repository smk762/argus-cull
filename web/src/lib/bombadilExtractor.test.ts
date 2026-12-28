// @vitest-environment jsdom
// Bombadil's page extractor (web/bombadil/spec.ts), run on a page whose resource timing buffer fills.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compileFunction } from "node:vm";
import ts from "typescript";
import { describe, expect, it } from "vitest";

type Extractor = (state: { document: Document; window: unknown }) => { requestsDropped: boolean; outsideRequests: string[] };

/** The function the spec hands to `extract`. The package ships types only (Bombadil's binary supplies the rest), so
the spec runs here with stand-ins for its imports. */
function extractor(): Extractor {
  let captured: Extractor | null = null;
  const anything: unknown = new Proxy(() => anything, { get: (_, key) => (key === "__esModule" ? true : anything) });
  const browser = {
    extract: (fn: Extractor) => {
      captured = fn;
      return { current: {} };
    },
    actions: anything,
    registerCustomAction: anything,
    weighted: anything,
  };
  const source = readFileSync(join(__dirname, "../../bombadil/spec.ts"), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  compileFunction(outputText, ["require", "exports"])((name: string) => (name === "@antithesishq/bombadil/browser" ? browser : anything), {});
  if (!captured) throw new Error("bombadil/spec.ts calls no extract()");
  return captured;
}

/** A page load whose browser keeps `size` resource entries, 250 by default, and drops the rest in silence. */
function pageLoad(size = 250) {
  const entries: { name: string }[] = [];
  return {
    fetch: (url: string, times = 1) => {
      for (let i = 0; i < times; i++) if (entries.length < size) entries.push({ name: url });
    },
    window: {
      location: { origin: "http://127.0.0.1:4173", pathname: "/" },
      performance: { getEntriesByType: (type: string) => (type === "resource" ? [...entries] : []), setResourceTimingBufferSize: (next: number) => void (size = next) },
    },
  };
}

describe("bombadil request checks", () => {
  const extract = extractor();
  const read = (page: ReturnType<typeof pageLoad>) => extract({ document, window: page.window });

  it("sees a request made after the browser's default 250 entries", () => {
    const page = pageLoad();
    read(page);
    page.fetch("http://127.0.0.1:4173/data-tape/thumbs/ab12-.webp", 300);
    page.fetch("https://elsewhere.example/x");
    expect(read(page)).toMatchObject({ outsideRequests: ["https://elsewhere.example/x"], requestsDropped: false });
  });

  it("reports a buffer that filled, before it was raised or after", () => {
    const early = pageLoad();
    early.fetch("http://127.0.0.1:4173/a.js", 251);
    expect(read(early).requestsDropped).toBe(true);
    expect(read(early).requestsDropped).toBe(true);
    const late = pageLoad();
    expect(read(late).requestsDropped).toBe(false);
    late.fetch("http://127.0.0.1:4173/a.js", 10_001);
    expect(read(late).requestsDropped).toBe(true);
  });

  it("raises the buffer even when the 250-entry default already filled", () => {
    const early = pageLoad();
    early.fetch("http://127.0.0.1:4173/a.js", 251);
    expect(read(early).requestsDropped).toBe(true);
    early.fetch("https://elsewhere.example/x");
    expect(read(early)).toMatchObject({ outsideRequests: ["https://elsewhere.example/x"], requestsDropped: true });
  });

  it("does not report a drop when a pre-raised buffer already holds more than 250 entries", () => {
    const page = pageLoad(100_000);
    page.fetch("http://127.0.0.1:4173/a.js", 300);
    expect(read(page).requestsDropped).toBe(false);
    page.fetch("https://elsewhere.example/x");
    expect(read(page)).toMatchObject({ outsideRequests: ["https://elsewhere.example/x"], requestsDropped: false });
  });
});
