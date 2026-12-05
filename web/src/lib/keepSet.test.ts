import { describe, expect, it } from "vitest";
import * as select from "./select";
import type { SelectResult } from "./types";

// Opening another scan leaves the old keep set in state until the new one lands, and for good if
// that call fails. Download paths, the "kept" count and Run stats read it only through keepSetFor.
describe("keep set for the scan on screen", () => {
  const keep: SelectResult = {
    scan_id: "scan-a",
    total: 2,
    kept: 1,
    rows: [
      { rel_path: "keep.png", abs_path: "/data/keep.png", keep_reason: "" },
      { rel_path: "drop.png", abs_path: "/data/drop.png", keep_reason: "below-score" },
    ],
  };

  it("hands out the keep set only to the scan it was selected for", () => {
    expect(typeof select.keepSetFor).toBe("function");
    expect(select.keepSetFor(keep, "scan-a")).toBe(keep);
    expect(select.keepSetFor(keep, "scan-b")).toBeNull();
    expect(select.keepSetFor(keep, null)).toBeNull();
    expect(select.keepSetFor(keep, undefined)).toBeNull();
    expect(select.keepSetFor(null, "scan-a")).toBeNull();
  });
});
