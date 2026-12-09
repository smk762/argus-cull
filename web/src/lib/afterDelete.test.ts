import { describe, expect, it } from "vitest";

import { Recounts, withoutRows, withRecount } from "./afterDelete";
import type { ImageResult, ScanSummary } from "./types";

const row = (rel_path: string, extra: Partial<ImageResult> = {}) => ({ rel_path, passed: true, is_duplicate: false, ...extra }) as ImageResult;
const scan = (scan_id: string, results: ImageResult[], counts: Partial<ScanSummary> = {}) =>
  ({ scan_id, results, total: results.length, passed: results.length, rejected: 0, duplicates: 0, ...counts }) as ScanSummary;

describe("after a delete", () => {
  it("drops the rows at once, with counts read off the rows left until the curator answers", () => {
    const before = scan("s", [row("a"), row("b", { passed: false }), row("c", { is_duplicate: true })], { passed: 2, rejected: 1, duplicates: 1 });
    const after = withoutRows(before, "s", new Set(["a"]));
    expect(after?.results.map((item) => item.rel_path)).toEqual(["b", "c"]);
    // A recount that never comes (the curator down) still leaves no count above the tiles shown.
    expect(after).toMatchObject({ total: 2, passed: 1, rejected: 1, duplicates: 1 });
  });

  it("takes the curator's recount, regrouped duplicates and all", () => {
    const shown = withoutRows(scan("s", [row("rep"), row("sib", { is_duplicate: true, duplicate_of: "rep" })], { duplicates: 1 }), "s", new Set(["rep"]));
    // The curator regrouped: with its representative gone, the sibling is no longer a duplicate.
    const fresh = scan("s", [row("sib")], { total: 1, passed: 1, duplicates: 0 });
    expect(withRecount(shown, fresh, new Set(["rep"]))).toBe(fresh);
  });

  it("keeps out a row the curator still lists, and counts only the rows shown", () => {
    const shown = scan("s", [row("c")]);
    // An older curator keeps moved files in its cache, and counts them.
    const fresh = scan("s", [row("a"), row("b"), row("c")], { total: 3 });
    const after = withRecount(shown, fresh, new Set(["a", "b"]));
    expect(after?.results.map((item) => item.rel_path)).toEqual(["c"]);
    expect(after?.total).toBe(1);
  });

  it("leaves another scan alone", () => {
    const other = scan("t", [row("a")]);
    expect(withoutRows(other, "s", new Set(["a"]))).toBe(other);
    expect(withRecount(other, scan("s", []), new Set(["a"]))).toBe(other);
    expect(withoutRows(null, "s", new Set(["a"]))).toBeNull();
  });
});

describe("Recounts", () => {
  it("drops a recount older than one already applied", () => {
    const recounts = new Recounts();
    const first = recounts.begin("s", ["a"]);
    const second = recounts.begin("s", ["b"]);
    // The second delete's recount lands first; the first one's, served before b went, must not replace it.
    expect(recounts.accept(second.seq)).toBe(true);
    expect(recounts.accept(first.seq)).toBe(false);
  });

  it("keeps out every row removed while recounts are in flight", () => {
    const recounts = new Recounts();
    const first = recounts.begin("s", ["a"]);
    const second = recounts.begin("s", ["b"]);
    expect([...first.gone].sort()).toEqual(["a", "b"]);
    expect([...second.gone].sort()).toEqual(["a", "b"]);
  });

  it("forgets the removed rows once the newest recount settles, so a rescan listing them is believed", () => {
    const recounts = new Recounts();
    const first = recounts.begin("s", ["a"]);
    recounts.settle(first.seq);
    expect([...recounts.begin("s", ["b"]).gone]).toEqual(["b"]);
  });

  it("keeps them while a newer recount is still out", () => {
    const recounts = new Recounts();
    const first = recounts.begin("s", ["a"]);
    recounts.begin("s", ["b"]);
    recounts.settle(first.seq);
    expect([...recounts.begin("s", ["c"]).gone].sort()).toEqual(["a", "b", "c"]);
  });

  it("starts afresh on another scan", () => {
    const recounts = new Recounts();
    recounts.begin("s", ["a"]);
    expect([...recounts.begin("t", ["b"]).gone]).toEqual(["b"]);
  });
});
