// Properties of the gallery order (lib/chunks.ts sortImages), over generated rows: every sort returns the rows it
// was given, the rows with no value last in both directions, the rest in order, and ties as they came (argus-cull#192).
import { describe, expect, it } from "vitest";

import { exposedSortKey, sortImages, youngestAge, type GridSort, type SortDirection } from "./chunks";
import { fc, galleryRow, override } from "./pbt";
import { effectiveUnsafe } from "./policies";
import { POSES, type ImageResult } from "./types";

const KEYED: readonly GridSort[] = ["quality", "nsfw", "policy", "age", "pose", "cluster"];
const direction = fc.constantFrom<SortDirection>("desc", "asc");
const rows = fc.array(galleryRow, { maxLength: 12 });
/** A label override per path, as the grid passes one: the policy sort follows it. */
const overrides = fc.dictionary(fc.constantFrom("a/1.jpg", "a/2.jpg", "b/1.jpg", "z.png"), override);

/** The value each sort orders by, null when the row has none. Cluster sorts by its size in the rows given. */
function sortKey(sort: GridSort, row: ImageResult, all: readonly ImageResult[], overrideOf: (rel: string) => string | null): number | null {
  if (sort === "quality") return row.score;
  if (sort === "nsfw") return exposedSortKey(row);
  if (sort === "age") return youngestAge(row);
  if (sort === "pose") {
    const rank = (POSES as readonly string[]).indexOf(row.primary_face_pose ?? "");
    return rank < 0 ? null : rank;
  }
  if (sort === "policy") {
    const unsafe = effectiveUnsafe(row, overrideOf(row.rel_path));
    return unsafe == null ? null : unsafe ? 1 : 0;
  }
  return row.primary_face_cluster ? all.filter((other) => other.primary_face_cluster === row.primary_face_cluster).length : null;
}

/** Where each row object sits in the input. Rows are compared by identity: two may be equal field for field. */
const positions = (input: readonly ImageResult[]) => new Map(input.map((row, index) => [row, index]));

describe("sortImages, over generated rows", () => {
  it("returns the rows it was given, each once, for every sort and direction", () => {
    fc.assert(
      fc.property(rows, fc.constantFrom<GridSort>("scanned", "filename", ...KEYED), direction, overrides, (input, sort, way, labels) => {
        const sorted = sortImages(input, sort, way, (rel) => labels[rel] ?? null);
        expect(sorted).toHaveLength(input.length);
        const at = positions(input);
        expect(sorted.map((row) => at.get(row)).sort((a, b) => a! - b!)).toEqual(input.map((_, index) => index));
      }),
    );
  });

  it("keeps the scan order, or flips it, for As scanned", () => {
    fc.assert(
      fc.property(rows, (input) => {
        expect(sortImages(input, "scanned", "desc")).toEqual(input);
        expect(sortImages(input, "scanned", "asc")).toEqual([...input].reverse());
      }),
    );
  });

  it("puts the rows with no value last in both directions, and the rest in order", () => {
    fc.assert(
      fc.property(rows, fc.constantFrom(...KEYED), direction, overrides, (input, sort, way, labels) => {
        const overrideOf = (rel: string) => labels[rel] ?? null;
        const keys = sortImages(input, sort, way, overrideOf).map((row) => sortKey(sort, row, input, overrideOf));
        const valued = keys.filter((key) => key != null);
        // Nothing with a value comes after a row without one.
        expect(keys.slice(0, valued.length)).toEqual(valued);
        expect([...valued].sort((a, b) => (way === "desc" ? b - a : a - b))).toEqual(valued);
      }),
    );
  });

  it("keeps rows with equal keys in the order they came", () => {
    fc.assert(
      fc.property(rows, fc.constantFrom(...KEYED), direction, overrides, (input, sort, way, labels) => {
        const overrideOf = (rel: string) => labels[rel] ?? null;
        const at = positions(input);
        const sorted = sortImages(input, sort, way, overrideOf);
        for (let i = 1; i < sorted.length; i += 1) {
          const [before, after] = [sorted[i - 1], sorted[i]];
          const tied = sortKey(sort, before, input, overrideOf) === sortKey(sort, after, input, overrideOf) && (sort !== "cluster" || before.primary_face_cluster === after.primary_face_cluster);
          if (tied) expect(at.get(before)).toBeLessThan(at.get(after)!);
        }
      }),
    );
  });

  it("orders file names A to Z or Z to A, numbers by value and case aside, and keeps rows of one name as they came", () => {
    // The order a file listing reads in: "2.jpg" before "10.jpg", "B/1.JPG" and "b/1.jpg" the same name.
    const names = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
    const base = (rel: string) => rel.split("/").pop() || rel;
    const compare = (a: ImageResult, b: ImageResult) => names.compare(base(a.rel_path), base(b.rel_path)) || names.compare(a.rel_path, b.rel_path);
    fc.assert(
      fc.property(rows, direction, (input, way) => {
        const at = positions(input);
        const sorted = sortImages(input, "filename", way);
        for (let i = 1; i < sorted.length; i += 1) {
          const order = compare(sorted[i - 1], sorted[i]);
          if (order === 0) expect(at.get(sorted[i - 1])).toBeLessThan(at.get(sorted[i])!);
          else expect(Math.sign(order)).toBe(way === "asc" ? -1 : 1);
        }
      }),
      // Pinned from the first run: two spellings of one name are a tie, kept in the order they came, both ways.
      { examples: [[[{ rel_path: "B/1.JPG" }, { rel_path: "b/1.jpg" }] as ImageResult[], "desc"]] },
    );
  });
});
