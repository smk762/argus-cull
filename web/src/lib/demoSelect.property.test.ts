// Properties of the demo's in-browser keep set (lib/demoSelect.ts), over generated requests against the committed
// tape: a frame the curator held or rejected is never kept, and the default filters give the recorded keep set
// back, for the whole scan and for any part of it (argus-cull#192).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { demoKeepReason, demoSelection } from "./demoSelect";
import { fc } from "./pbt";
import { availability, selectBody } from "./select";
import { parseScan, parseTape } from "./tape";
import { AGE_BRACKETS, CONTENT_RATINGS, DEFAULT_FILTER, ENVIRONMENTS, EXPOSED_LABELS, GARMENTS, GENDERS, NUDENET_LABELS, POSES, type Detectors, type ImageResult, type SelectRequest } from "./types";

const TAPE = new URL("../../public/data-tape/", import.meta.url);
const tape = parseTape(JSON.parse(readFileSync(new URL("tape.json", TAPE), "utf8")));
const scan = parseScan(JSON.parse(readFileSync(new URL("scan.json", TAPE), "utf8")), tape);
const recorded = new Map(tape.select.result.rows.map((row) => [row.rel_path, row.keep_reason]));
const defaults = selectBody(DEFAULT_FILTER, availability(tape.detectors as Detectors, scan), scan);

const conf = fc.oneof(fc.constantFrom(0, 0.5, 1), fc.double({ min: 0, max: 1, noNaN: true }));
const some = <T,>(values: readonly T[]) => fc.option(fc.subarray([...values]));
const clusters = [...new Set(scan.results.map((image) => image.primary_face_cluster).filter((id): id is string => id != null))];
const scenes = [...new Set(scan.results.flatMap((image) => image.scene?.categories.map((category) => category.label) ?? []))].slice(0, 6);
const policies = [...new Set(scan.results.flatMap((image) => Object.keys(image.guard_variants ?? {})))];

/** Any request the sidebar could send, and many it could not: every filter on or off, loose or strict. */
const request: fc.Arbitrary<SelectRequest> = fc.record(
  {
    min_score: fc.oneof(fc.constantFrom(0, -1, 0.6), conf),
    keep_similar: fc.boolean(),
    face_clusters: some(clusters),
    face_poses: some(POSES),
    face_genders: some(GENDERS),
    face_ages: some(AGE_BRACKETS),
    min_age_years: fc.option(fc.integer({ min: 0, max: 90 })),
    max_age_years: fc.option(fc.integer({ min: 0, max: 90 })),
    min_attribute_conf: conf,
    scenes: some(scenes),
    scene_environments: some(ENVIRONMENTS),
    min_scene_conf: conf,
    garments: some(GARMENTS.slice(0, 6)),
    exclude_garments: some(GARMENTS.slice(0, 6)),
    min_garment_conf: conf,
    garments_uncropped: fc.boolean(),
    nsfw_threshold: fc.option(conf),
    nsfw_label_thresholds: fc.option(fc.dictionary(fc.constantFrom(...EXPOSED_LABELS), conf)),
    nsfw_exposed_labels: fc.subarray([...NUDENET_LABELS]),
    content_ratings: some(CONTENT_RATINGS),
    guard_unsafe: fc.boolean(),
    guard_rules: some(["A", "B", "C", "safe"]),
    guard_policies: fc.subarray(policies),
  },
  { requiredKeys: ["min_score", "keep_similar", "face_clusters", "face_poses", "face_genders", "face_ages", "min_age_years", "max_age_years", "min_attribute_conf", "scenes", "scene_environments", "min_scene_conf", "garments", "exclude_garments", "min_garment_conf", "garments_uncropped", "nsfw_threshold", "nsfw_label_thresholds", "guard_unsafe", "guard_rules"] },
);

const image = fc.constantFrom(...scan.results);
/** What the recorded keep set may say of a frame: nothing, kept, held, or any other reason. */
const recordedReason = fc.oneof(fc.constantFrom(undefined, "", "minor-exposed", "below-score", "rejected"), fc.string({ maxLength: 12 }));

describe("demoKeepReason, over generated requests", () => {
  it("never keeps a frame recorded as held, whatever the request", () => {
    fc.assert(
      fc.property(image, request, (frame, req) => {
        expect(demoKeepReason(frame, req, "minor-exposed")).toBe("minor-exposed");
      }),
    );
  });

  it("never keeps a frame that did not pass, whatever the request and whatever the recording says of it", () => {
    fc.assert(
      fc.property(image, request, recordedReason, (frame, req, reason) => {
        const rejected: ImageResult = { ...frame, passed: false };
        expect(demoKeepReason(rejected, req, reason)).not.toBe("");
        // A reject keeps the curator's own reason when the recording has one.
        if (reason) expect(demoKeepReason(rejected, req, reason)).toBe(reason);
      }),
    );
  });
});

describe("demoSelection, over generated requests", () => {
  it("keeps no held or rejected frame, and counts what it kept", () => {
    fc.assert(
      fc.property(request, (req) => {
        const mine = demoSelection(scan, req, tape.select.result);
        expect(mine.rows.map((row) => row.rel_path)).toEqual(scan.results.map((frame) => frame.rel_path));
        expect(mine.total).toBe(scan.results.length);
        expect(mine.kept).toBe(mine.rows.filter((row) => row.keep_reason === "").length);
        for (const [index, frame] of scan.results.entries()) {
          if (!frame.passed || recorded.get(frame.rel_path) === "minor-exposed") expect(mine.rows[index].keep_reason, frame.rel_path).not.toBe("");
        }
      }),
    );
  });

  it("gives back the recorded keep set under the default filters, for any part of the scan in any order", () => {
    expect(scan.results.some((frame) => !frame.passed)).toBe(true);
    expect(tape.select.result.kept).toBeGreaterThan(0);
    fc.assert(
      fc.property(fc.shuffledSubarray(scan.results), fc.constantFrom(defaults, tape.select.request), (part, req) => {
        const mine = demoSelection({ ...scan, results: part }, req, tape.select.result);
        expect(mine.rows.map((row) => [row.rel_path, row.keep_reason])).toEqual(part.map((frame) => [frame.rel_path, recorded.get(frame.rel_path)]));
        expect(mine.kept).toBe(part.filter((frame) => recorded.get(frame.rel_path) === "").length);
      }),
      // The whole scan as recorded: the keep set the demo opens on.
      { examples: [[scan.results, defaults]] },
    );
  });
});
