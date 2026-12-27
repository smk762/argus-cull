// Properties of the page's URL state (lib/urlState.ts parseView and serializeView): any query string reads without
// throwing and settles after one round, and every view the page can hold comes back from its own URL (argus-cull#192).
import { describe, expect, it } from "vitest";

import { fc } from "./pbt";
import { CONTENT_RATINGS, DEFAULT_CROP_MAX_CUT, ENVIRONMENTS, GARMENTS, GENDERS, MAX_CROP_MAX_CUT, MIN_CROP_MAX_CUT, NUDENET_LABELS, POSES, PREFILTERS, type FilterState, type ViewState } from "./types";
import { parseView, serializeView } from "./urlState";

const KEYS = ["f", "scan", "folder", "page", "photo", "view", "show", "cluster", "policy", "variants", "garments", "set", "bodies", "drop", "crop", "cropcut", "name", "min_score", "keep_similar", "min_age", "max_age", "min_attr_conf", "min_scene_conf", "min_garment_conf", "uncropped", "nsfw", "guard_unsafe"];
const FACETS = ["cluster", "pose", "gender", "age", "scene", "env", "garment", "exclude", "exposed", "rating", "rule", "", "nope"];

/** Any UTF-16 string, lone surrogates included: what `location.search` can hold once decoded. */
const anyText = fc.array(fc.integer({ min: 0, max: 0xffff }), { maxLength: 12 }).map((units) => String.fromCharCode(...units));
/** Text a field can hold and a URL can carry back: well-formed, with the characters a query string gives meaning to. */
const text = fc.oneof(fc.string({ unit: "grapheme", maxLength: 12 }), fc.constantFrom("a b", "a+b", "a&b=c", "100%", "%zz", "a:b", "#x", "?", "é", "none"));
const filled = text.filter((value) => value !== "");
const hostileValue = fc.oneof(
  anyText,
  text,
  fc.constantFrom("", "1", "0", "-1", "1e999", "-1e999", "NaN", "Infinity", "0x10", " 5 ", "1.005", "0.2", "0.195", "1.004", "1e21", "true", "on", "detect", "kept", "people", ",", ",,a,", "nsfw,no-age", ":", "a:", ":a"),
  fc.tuple(fc.constantFrom(...FACETS), fc.oneof(text, fc.constantFrom(...POSES, ...GARMENTS.slice(0, 3), ...NUDENET_LABELS.slice(0, 4), "none", "safe"))).map(([group, term]) => `${group}:${term}`),
);

/** A query string: raw junk, or pairs of the keys the page reads with values it does not expect. */
const query = fc.oneof(
  anyText,
  fc.string({ maxLength: 40 }),
  fc.array(fc.tuple(fc.oneof(fc.constantFrom(...KEYS), text), hostileValue), { maxLength: 8 }).map((pairs) => new URLSearchParams(pairs).toString()),
  fc.array(fc.tuple(fc.constantFrom(...KEYS), fc.string({ maxLength: 8 })), { maxLength: 8 }).map((pairs) => pairs.map(([key, value]) => `${key}=${value}`).join("&")),
);

const hundredths = (min: number, max: number) => fc.integer({ min, max }).map((value) => value / 100);
const policy = fc.stringMatching(/^[A-Za-z0-9][A-Za-z0-9_-]{0,12}$/);
const clusterId = fc.oneof(fc.nat(40).map((n) => `face_${n}`), fc.stringMatching(/^[a-z][a-z0-9]{0,6}$/));
const faceName = text.filter((name) => name.trim() !== "");

const filter: fc.Arbitrary<FilterState> = fc.record({
  minScore: hundredths(0, 100),
  keepSimilar: fc.boolean(),
  faceClusters: fc.uniqueArray(filled, { maxLength: 3 }),
  facePoses: fc.subarray([...POSES]),
  faceGenders: fc.subarray([...GENDERS]),
  minAgeYears: fc.option(hundredths(0, 12000)),
  maxAgeYears: fc.option(hundredths(0, 12000)),
  minAttributeConf: hundredths(0, 100),
  scenes: fc.uniqueArray(filled, { maxLength: 3 }),
  sceneEnvironments: fc.subarray([...ENVIRONMENTS]),
  minSceneConf: hundredths(0, 100),
  garments: fc.subarray([...GARMENTS]),
  excludeGarments: fc.subarray([...GARMENTS]),
  minGarmentConf: hundredths(0, 100),
  garmentsUncropped: fc.boolean(),
  nsfwThreshold: fc.option(hundredths(20, 100)),
  nsfwExposedLabels: fc.subarray([...NUDENET_LABELS]),
  contentRatings: fc.subarray([...CONTENT_RATINGS]),
  guardUnsafe: fc.boolean(),
  guardRules: fc.uniqueArray(filled, { maxLength: 3 }),
});

/** A view the page can hold: every field as its control sets it. The crop cut exists only while the crop is on. */
const view: fc.Arbitrary<ViewState> = fc
  .record({
    scan: fc.option(filled),
    folder: text,
    page: fc.integer({ min: 1, max: 100000 }),
    photo: fc.option(filled),
    view: fc.constantFrom("grid", "people"),
    show: fc.constantFrom("all", "kept", "left-out"),
    cluster: fc.option(filled),
    guardPolicy: fc.option(policy),
    guardVariants: fc.uniqueArray(policy, { maxLength: 3 }),
    withGarments: fc.boolean(),
    setAge: fc.boolean(),
    readBodies: fc.boolean(),
    drops: fc.subarray([...PREFILTERS]),
    cropWatermarks: fc.boolean(),
    cropMaxCut: fc.integer({ min: MIN_CROP_MAX_CUT, max: MAX_CROP_MAX_CUT }),
    faceNames: fc.dictionary(clusterId, faceName, { maxKeys: 3 }),
    filter,
  })
  .map((made) => ({ ...made, cropMaxCut: made.cropWatermarks ? made.cropMaxCut : DEFAULT_CROP_MAX_CUT }) as ViewState);

const LISTS = ["faceClusters", "facePoses", "faceGenders", "scenes", "sceneEnvironments", "garments", "excludeGarments", "nsfwExposedLabels", "contentRatings", "guardRules"] as const;

/**
 * The view as a URL holds it: the ticked lists in one order, since a URL keeps what is ticked and not the order of
 * the clicks, and no crop cut while the crop is off, since the cut is written only beside `crop=detect`.
 */
function settled(state: ViewState): ViewState {
  const sorted = Object.fromEntries(LISTS.map((key) => [key, [...state.filter[key]].sort()]));
  return { ...state, cropMaxCut: state.cropWatermarks ? state.cropMaxCut : DEFAULT_CROP_MAX_CUT, faceNames: { ...state.faceNames }, filter: { ...state.filter, ...sorted } };
}

const read = (search: string) => parseView(new URLSearchParams(search));

describe("parseView and serializeView, over generated queries and views", () => {
  it("draws only well-formed text into a view field", () => {
    fc.assert(fc.property(text, (value) => value.isWellFormed()));
  });

  it("reads any query string without throwing, into a view its own URL gives back", () => {
    fc.assert(
      fc.property(query, (search) => {
        const first = read(search);
        expect(Number.isInteger(first.page) && first.page >= 1).toBe(true);
        const written = serializeView(first);
        const second = read(written.slice(1));
        expect(settled(second)).toEqual(settled(first));
        expect(serializeView(second)).toBe(written);
      }),
    );
  });

  it("reads a key with no value as it reads the query without that key", () => {
    fc.assert(
      fc.property(query, fc.constantFrom(...KEYS), fc.boolean(), (search, key, first) => {
        const params = new URLSearchParams(search);
        fc.pre(!params.has(key));
        // URLSearchParams drops one leading "?" and only at the very start: put after the blank key it would
        // turn the first key into "?scan", so it is taken off before the key goes in front.
        const blank = first ? `${key}=&${search.replace(/^\?/, "")}` : `${params.toString()}&${key}=`;
        expect(read(blank)).toEqual(read(first ? search : params.toString()));
      }),
      // Pinned: a blank cropcut read as the smallest cut, 1%, where every other blank number reads as unset.
      // And a query that starts with "?", which the blank key in front must not hide.
      { examples: [["crop=detect", "cropcut", false], ["?scan=x", "page", true]] },
    );
  });

  it("gives back every view the page can hold from that view's URL", () => {
    fc.assert(
      fc.property(view, (state) => {
        const written = serializeView(state);
        expect(written === "" || written.startsWith("?")).toBe(true);
        expect(settled(read(written.slice(1)))).toEqual(settled(state));
      }),
    );
  });
});
