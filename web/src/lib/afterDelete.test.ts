import { describe, expect, it } from "vitest";

import { withoutRows, withRecount } from "./afterDelete";
import type { ImageResult, ScanSummary } from "./types";

const row = (rel_path: string, extra: Partial<ImageResult> = {}) => ({ rel_path, passed: true, is_duplicate: false, ...extra }) as ImageResult;
const scan = (scan_id: string, results: ImageResult[], counts: Partial<ScanSummary> = {}) =>
  ({ scan_id, results, total: results.length, passed: results.length, rejected: 0, duplicates: 0, ...counts }) as ScanSummary;

describe("after a delete", () => {
  it("drops the rows at once and leaves the counts to the curator", () => {
    const before = scan("s", [row("a"), row("b"), row("c", { is_duplicate: true })], { duplicates: 1 });
    const after = withoutRows(before, "s", new Set(["a"]));
    expect(after?.results.map((item) => item.rel_path)).toEqual(["b", "c"]);
    // Not recounted here: the curator's own rules decide what passed and what is a duplicate.
    expect(after).toMatchObject({ total: 3, passed: 3, rejected: 0, duplicates: 1 });
  });

  it("takes the curator's recount, regrouped duplicates and all", () => {
    const shown = withoutRows(scan("s", [row("rep"), row("sib", { is_duplicate: true, duplicate_of: "rep" })], { duplicates: 1 }), "s", new Set(["rep"]));
    // The curator regrouped: with its representative gone, the sibling is no longer a duplicate.
    const fresh = scan("s", [row("sib")], { total: 1, passed: 1, duplicates: 0 });
    expect(withRecount(shown, fresh, new Set(["rep"]))).toBe(fresh);
  });

  it("keeps out a row the curator still lists, and every earlier delete's rows too", () => {
    const shown = scan("s", [row("c")]);
    const fresh = scan("s", [row("a"), row("b"), row("c")], { total: 3 });
    const after = withRecount(shown, fresh, new Set(["a", "b"]));
    expect(after?.results.map((item) => item.rel_path)).toEqual(["c"]);
    expect(after?.total).toBe(3);
  });

  it("leaves another scan alone", () => {
    const other = scan("t", [row("a")]);
    expect(withoutRows(other, "s", new Set(["a"]))).toBe(other);
    expect(withRecount(other, scan("s", []), new Set(["a"]))).toBe(other);
    expect(withoutRows(null, "s", new Set(["a"]))).toBeNull();
  });
});
