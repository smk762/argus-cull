import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { ExportResult } from "@/lib/types";

import { ExportDialog } from "./ExportDialog";

const MOVED: ExportResult = {
  manifest_version: "1",
  manifest_path: null,
  mode: "move",
  copied: 1,
  skipped: 2,
  dest: "/data/out/selection",
  selected_rel_paths: ["a.png", "b.png", "sub/c.png"],
  exported_paths: { "a.png": "a.png" },
  exported_abs_paths: { "a.png": "/data/out/selection/a.png" },
};

function dialog(result: ExportResult): string {
  return renderToStaticMarkup(
    <ExportDialog allowMove busy={false} progress={null} error={null} result={result} onClose={() => {}} onExport={() => {}} onDownloadExported={() => {}} />,
  );
}

describe("ExportDialog", () => {
  it("lists every image a move left behind, with the file in its way", () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ source: `many/${i}.png`, kept: `many/${i}.txt` }));
    const html = dialog({ ...MOVED, conflicts: [{ source: "b.png", kept: "b.png" }, { source: "sub/c.png", kept: "sub/c.txt" }, ...many] });
    expect(html).toContain("62 files were not moved");
    expect(html).toContain("still in");
    expect(html).toContain("b.png: b.png is already there");
    expect(html).toContain("sub/c.png: sub/c.txt is already there");
    for (const { source, kept } of many) expect(html).toContain(`${source}: ${kept} is already there`);
  });

  it("speaks of one file in the singular", () => {
    expect(dialog({ ...MOVED, conflicts: [{ source: "b.png", kept: "b.png" }] })).toContain("1 file was not moved");
  });

  it("shows no conflict note when there is none, or when an older curator sends no list", () => {
    for (const result of [MOVED, { ...MOVED, conflicts: [] }]) expect(dialog(result)).not.toContain("not moved");
  });
});
