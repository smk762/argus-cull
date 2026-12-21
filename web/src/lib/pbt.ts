/**
 * Property tests (fast-check, argus-cull#192): the run profiles, and the generators the `*.property.test.ts`
 * files share. Imported only by tests.
 *
 * Profiles, as the suite's Hypothesis ones (ai-code-auditor `tests/conftest.py`), picked by `FAST_CHECK_PROFILE`:
 *
 *   - `ci`: a fixed seed, so a red run is the same run on a re-try and a green one hides no flake behind luck.
 *     The default when `CI` is set.
 *   - `dev`: a fresh seed every run, so a local run explores new cases. The default otherwise.
 *   - `deep`: thousands of cases per property, for a hunt after `shouldBlur`, the proxy or the URL state changes.
 *
 * A name that is not one of these runs the default profile and says so, rather than failing the run or silently
 * running nothing. A failure prints its seed and path: pin the shrunk case in the test's `examples` with the fix.
 */
import fc from "fast-check";

import type { BlurPolicy } from "./chunks";
import { EXPOSED_LABELS, NUDENET_LABELS, POSES, type GuardResult, type ImageResult } from "./types";

export const PROFILES = {
  ci: { seed: 192, numRuns: 200 },
  dev: { numRuns: 200 },
  deep: { numRuns: 5000 },
} as const satisfies Record<string, fc.Parameters<unknown>>;

export type ProfileName = keyof typeof PROFILES;

/** The profile an environment asks for. An unregistered name falls back to the default, with a warning to print. */
export function pickProfile(env: Record<string, string | undefined>): { name: ProfileName; warning: string | null } {
  const fallback: ProfileName = env.CI ? "ci" : "dev";
  const asked = env.FAST_CHECK_PROFILE?.trim();
  if (!asked) return { name: fallback, warning: null };
  if (Object.hasOwn(PROFILES, asked)) return { name: asked as ProfileName, warning: null };
  return { name: fallback, warning: `FAST_CHECK_PROFILE=${asked} is not a profile (${Object.keys(PROFILES).join(", ")}); running ${fallback}` };
}

const picked = pickProfile(process.env);
if (picked.warning) console.warn(picked.warning);
fc.configureGlobal(PROFILES[picked.name]);

export { fc };

// ── frames ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** A score in 0..1, leaning on the lines the blur rules cut at (0.2 under-18, 0.25 default blur). */
export const score = fc.oneof(fc.constantFrom(0, 0.19, 0.2, 0.21, 0.25, 0.26, 1), fc.double({ min: 0, max: 1, noNaN: true }));

/** An age in years on both sides of 18. */
export const years = fc.oneof(fc.constantFrom(0, 17, 17.96, 18, 18.04, 40), fc.double({ min: 0, max: 90, noNaN: true }));
/** An age the under-18 rules read as a minor. */
export const minorYears = fc.oneof(fc.constantFrom(0, 12, 17, 17.96), fc.double({ min: 0, max: 18, maxExcluded: true, noNaN: true }));

const POLICIES = ["adult", "default", "adult-cautious"] as const;
/** A label's policy override: none, a policy a scan may have run, or one it did not. */
export const override = fc.constantFrom(null, ...POLICIES, "not-run");

const verdict: fc.Arbitrary<GuardResult> = fc.record(
  { safe: fc.boolean(), rules: fc.subarray(["A", "B. Real-World Crimes & Public Safety", "c"]), policy: fc.constantFrom(...POLICIES) },
  { requiredKeys: ["safe", "rules"] },
);

const ageSource = fc.constantFrom("mivolo", "mivolo", "fairface", null, undefined);
const attributes = fc.option(fc.record({ age_years: fc.option(years), age_source: ageSource, age: fc.constantFrom("20-29", "10-19", null) }, { requiredKeys: [] }));

const nsfw = fc.record(
  {
    labels: fc.dictionary(fc.constantFrom(...EXPOSED_LABELS, "FACE_FEMALE", "BELLY_EXPOSED"), score),
    exposed_score: score,
    detections: fc.constant<never[]>([]),
  },
  { requiredKeys: ["labels", "detections"] },
);

/**
 * A frame as the blur rules read it: any mix of pass or reject, a NudeNet result or none, verdicts, and ages from
 * faces, bodies and the set. Wider than what one curator version sends, since the rules must hold on all of it.
 */
export const frame = fc.record(
  {
    passed: fc.boolean(),
    reject_reason: fc.constantFrom(null, "", "blurry (sharpness=5.9 < 100.0)", "crop:overlay", "prefilter:nsfw", "something new"),
    nsfw: fc.option(nsfw),
    nudenet_failed: fc.boolean(),
    guard: fc.option(verdict),
    guard_variants: fc.dictionary(fc.constantFrom(...POLICIES), fc.option(verdict)),
    primary_face_attributes: attributes,
    faces: fc.array(fc.record({ primary: fc.boolean(), attributes }, { requiredKeys: ["attributes"] }), { maxLength: 3 }),
    set_age: fc.option(fc.record({ years, faces: fc.constant(4), cluster_id: fc.constant("face_1"), share: fc.constant(0.9) })),
    people: fc.array(fc.record({ face_index: fc.option(fc.nat(2)), age_years: fc.option(years), age_source: ageSource }), { maxLength: 2 }),
  },
  { requiredKeys: ["reject_reason"] },
);

export type Frame = typeof frame extends fc.Arbitrary<infer T> ? T : never;

/** The checks a frame may still wait on, as `blurChecks` hands them over, plus one no rule reads. */
export const pending = fc.subarray(["nsfw", "faces", "guard", "nsfw-missed", "scenes"]);

export const blurPolicy: fc.Arbitrary<BlurPolicy> = fc.record({ exposedScore: score, policyBlur: fc.boolean(), unblurNsfw: fc.boolean() }, { requiredKeys: ["exposedScore", "policyBlur"] });

/**
 * The frame with one more reading under 18, each way a scan can add one: another face, a person with no visible
 * face, the primary face's own reading when the face list does not carry it, and the set's age on a frame that has
 * no reading of its own (the only frame a set age speaks for).
 */
export const withMinorAge = (image: Frame): fc.Arbitrary<Frame> =>
  minorYears.chain((age) => {
    const face = { age_years: age, age_source: "mivolo" as const };
    const faces = image.faces ?? [];
    const ways: Frame[] = [
      { ...image, faces: [...faces, { attributes: face }] },
      { ...image, faces: [...faces, { primary: true, attributes: face }] },
      { ...image, people: [...(image.people ?? []), { face_index: null, age_years: age, age_source: "mivolo" as const }] },
    ];
    const primaryRead = image.primary_face_attributes?.age_years != null;
    if (!primaryRead && !faces.some((one) => one.primary)) ways.push({ ...image, primary_face_attributes: { ...image.primary_face_attributes, ...face } });
    const unread = !primaryRead && faces.every((one) => one.attributes?.age_years == null) && (image.people ?? []).every((person) => person.age_years == null);
    if (unread) ways.push({ ...image, set_age: { years: age, faces: 4, cluster_id: "face_1", share: 0.9 } });
    return fc.constantFrom(...ways);
  });

// ── gallery rows ─────────────────────────────────────────────────────────────────────────────────────────────────

/** A gallery row for `sortImages`: few distinct values per key, so ties and missing values are common. */
export const galleryRow: fc.Arbitrary<ImageResult> = fc
  .record({
    rel_path: fc.constantFrom("a/1.jpg", "a/2.jpg", "a/10.jpg", "b/1.jpg", "B/1.JPG", "z.png", "1.jpg"),
    score: fc.constantFrom(0, 0.5, 0.75, 1),
    nsfw: fc.option(fc.record({ labels: fc.dictionary(fc.constantFrom(...NUDENET_LABELS.slice(0, 6)), fc.constantFrom(0, 0.3, 0.9)), exposed_score: fc.constantFrom(0, 0.3, 0.9), detections: fc.constant([]) }, { requiredKeys: ["labels", "detections"] })),
    guard: fc.option(verdict),
    guard_variants: fc.dictionary(fc.constantFrom(...POLICIES), fc.option(verdict)),
    primary_face_pose: fc.constantFrom(null, ...POSES, "tilted"),
    primary_face_cluster: fc.constantFrom(null, "face_1", "face_2", "face_3"),
    primary_face_attributes: fc.option(fc.record({ age_years: fc.option(fc.constantFrom(17, 20, 20, 35)), age_source: fc.constant("mivolo") })),
  })
  .map((row) => row as unknown as ImageResult);
