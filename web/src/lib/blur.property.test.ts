// Properties of the blur and its veil (lib/chunks.ts shouldBlur and revealHeld, lib/veil.ts veilFor), over
// generated frames rather than the tape's: CLAUDE.md "Must never happen", rows 1 to 3 (argus-cull#192).
import { describe, expect, it } from "vitest";

import { isMinorExposed, NSFW_MISSED, revealHeld, shouldBlur } from "./chunks";
import { blurPolicy, fc, frame, override, pending, pickProfile, PROFILES, score, withMinorAge, type Frame } from "./pbt";
import { EXPOSED_LABELS } from "./types";
import { veilFor } from "./veil";

type Veiled = Parameters<typeof veilFor>[0];
const read = (image: Frame) => image as unknown as Veiled;

/** The veils the viewer can never lift. */
const HELD_KINDS = ["held", "scanning", "minor"];

/** A value at a line or over it, the line itself as likely as all the rest. */
const atLeast = (line: number) => fc.oneof(fc.constant(line), fc.double({ min: line, max: 1, noNaN: true }));

/**
 * A NudeNet result whose exposed reading is `line` or more, carried by an exposed class or by the exposed score.
 * The other of the two is absent or any score at all, a lower one included: the reading is the higher of the two.
 */
const readingAtLeast = (line: number) =>
  fc.tuple(atLeast(line), fc.constantFrom(...EXPOSED_LABELS), fc.boolean(), fc.option(score)).map(([value, label, byClass, other]) =>
    byClass
      ? { labels: { [label]: value } as Record<string, number>, ...(other == null ? {} : { exposed_score: other }), detections: [] }
      : { labels: (other == null ? {} : { [label]: other }) as Record<string, number>, exposed_score: value, detections: [] },
  );

/** The frame with no age of its own: no reading from a face or from a body. The set's age stays as it was. */
const unread = (image: Frame) => ({ ...image, primary_face_attributes: null, faces: [], people: [] });

describe("the property-test profiles", () => {
  it("fall back to the default, with a warning, for a name that is not a profile", () => {
    expect(pickProfile({})).toEqual({ name: "dev", warning: null });
    expect(pickProfile({ CI: "true" })).toEqual({ name: "ci", warning: null });
    expect(pickProfile({ CI: "true", FAST_CHECK_PROFILE: "deep" })).toEqual({ name: "deep", warning: null });
    expect(pickProfile({ FAST_CHECK_PROFILE: " " })).toEqual({ name: "dev", warning: null });
    const typo = pickProfile({ CI: "true", FAST_CHECK_PROFILE: "depe" });
    expect(typo.name).toBe("ci");
    expect(typo.warning).toMatch(/FAST_CHECK_PROFILE=depe is not a profile \(ci, dev, deep\); running ci/);
    // A name every object carries is still not a profile.
    expect(pickProfile({ FAST_CHECK_PROFILE: "toString" }).warning).toMatch(/not a profile/);
    expect(PROFILES.ci.seed).toBeTypeOf("number");
  });
});

describe("shouldBlur, over generated frames", () => {
  it("blurs a frame that did not pass, under every blur setting and override", () => {
    fc.assert(
      fc.property(frame, pending, blurPolicy, override, (image, checks, blur, policy) => {
        expect(shouldBlur(read({ ...image, passed: false }), checks, blur, policy)).toBe(true);
      }),
    );
  });

  it("blurs a frame still waiting on its NudeNet score, or one NudeNet missed", () => {
    fc.assert(
      fc.property(frame, pending, blurPolicy, override, fc.constantFrom("nsfw", NSFW_MISSED), (image, checks, blur, policy, waiting) => {
        expect(shouldBlur(read({ ...image, nsfw: null }), [...checks, waiting], blur, policy)).toBe(true);
      }),
    );
  });

  it("blurs every frame revealHeld holds, whatever the setting", () => {
    fc.assert(
      fc.property(frame, pending, blurPolicy, override, (image, checks, blur, policy) => {
        fc.pre(revealHeld(read(image), checks));
        expect(shouldBlur(read(image), checks, blur, policy)).toBe(true);
      }),
    );
  });

  it("blurs and holds an under-18 reading once an exposed class or the exposed score reaches 0.2", () => {
    fc.assert(
      fc.property(frame.chain(withMinorAge), readingAtLeast(0.2), pending, blurPolicy, override, (image, nsfw, checks, blur, policy) => {
        const minor = read({ ...image, nsfw });
        expect(isMinorExposed(minor)).toBe(true);
        expect(revealHeld(minor, checks)).toBe(true);
        expect(shouldBlur(minor, checks, { ...blur, unblurNsfw: true }, policy)).toBe(true);
        expect(veilFor(minor, checks, blur, policy)?.unblur).toBe(false);
      }),
    );
  });

  it("holds a scored frame with no age of its own while face detection runs, once its exposed reading reaches 0.2", () => {
    fc.assert(
      fc.property(frame, readingAtLeast(0.2), pending, blurPolicy, override, (image, nsfw, checks, blur, policy) => {
        // Passed and scored, so nothing but the ages still coming holds it. A set age, adult or not, does not stand
        // in for the frame's own reading while faces run.
        const waiting = read({ ...unread(image), passed: true, nsfw });
        const running = [...checks, "faces"];
        expect(revealHeld(waiting, running)).toBe(true);
        expect(shouldBlur(waiting, running, { ...blur, unblurNsfw: true }, policy)).toBe(true);
        expect(veilFor(waiting, running, blur, policy)?.unblur).toBe(false);
      }),
    );
  });

  it("blurs a scored frame whose exposed reading is at the blur score or over it, while Unblur NSFW is off", () => {
    fc.assert(
      fc.property(
        frame,
        blurPolicy.chain((blur) => fc.tuple(fc.constant(blur), readingAtLeast(blur.exposedScore))),
        pending,
        override,
        (image, [blur, nsfw], checks, policy) => {
          expect(shouldBlur(read({ ...image, nsfw }), checks, { ...blur, unblurNsfw: false }, policy)).toBe(true);
        },
      ),
    );
  });

  it("blurs a frame with no age at all from 0.2, however high the blur score is set, while Unblur NSFW is off", () => {
    fc.assert(
      fc.property(frame, readingAtLeast(0.2), pending, blurPolicy, override, (image, nsfw, checks, blur, policy) => {
        // No age, so the under-18 rule cannot speak for it: the frame blurs at 0.2 even under a higher blur score.
        const ageless = read({ ...unread(image), set_age: null, nsfw });
        expect(shouldBlur(ageless, checks, { ...blur, unblurNsfw: false }, policy)).toBe(true);
      }),
    );
  });

  it("blurs a frame NudeNet failed on, whatever score EraX alone gave it, while Unblur NSFW is off", () => {
    fc.assert(
      fc.property(frame, pending, blurPolicy, override, (image, checks, blur, policy) => {
        const eraxOnly = read({ ...image, nudenet_failed: true, nsfw: image.nsfw ?? { labels: {}, detections: [] } });
        expect(shouldBlur(eraxOnly, checks, { ...blur, unblurNsfw: false }, policy)).toBe(true);
      }),
    );
  });

  it("blurs a frame its official policy flags, while policy blur is on and Unblur NSFW is off", () => {
    fc.assert(
      fc.property(frame, pending, blurPolicy, fc.constantFrom(null, "default", "not-run"), (image, checks, blur, policy) => {
        // One verdict, unsafe and unnamed (so it reads as "default"): the override names it, names a policy with no
        // verdict here, or is not set, and each of those follows this verdict.
        const flagged = read({ ...image, guard: { safe: false, rules: ["B"] }, guard_variants: {} });
        expect(shouldBlur(flagged, checks, { ...blur, policyBlur: true, unblurNsfw: false }, policy)).toBe(true);
      }),
    );
  });

  it("leaves a frame with a reading under 18 as it was when Unblur NSFW is switched on", () => {
    fc.assert(
      fc.property(frame.chain(withMinorAge), pending, blurPolicy, override, (image, checks, blur, policy) => {
        expect(shouldBlur(read(image), checks, { ...blur, unblurNsfw: true }, policy)).toBe(shouldBlur(read(image), checks, { ...blur, unblurNsfw: false }, policy));
      }),
    );
  });

  it("never lifts a blur, or a hold, because a reading under 18 was added", () => {
    fc.assert(
      fc.property(
        frame.chain((image) => fc.tuple(fc.constant(image), withMinorAge(image))),
        pending,
        blurPolicy,
        override,
        ([image, younger], checks, blur, policy) => {
          if (shouldBlur(read(image), checks, blur, policy)) expect(shouldBlur(read(younger), checks, blur, policy)).toBe(true);
          if (revealHeld(read(image), checks)) expect(revealHeld(read(younger), checks)).toBe(true);
        },
      ),
    );
  });
});

describe("veilFor, over generated frames", () => {
  it("returns a veil exactly when shouldBlur is true", () => {
    fc.assert(
      fc.property(frame, pending, blurPolicy, override, (image, checks, blur, policy) => {
        expect(veilFor(read(image), checks, blur, policy) != null).toBe(shouldBlur(read(image), checks, blur, policy));
      }),
    );
  });

  it("never offers unblur on a held, scanning or under-18 veil, and offers it on the others", () => {
    fc.assert(
      fc.property(frame, pending, blurPolicy, override, (image, checks, blur, policy) => {
        const veil = veilFor(read(image), checks, blur, policy);
        fc.pre(veil != null);
        expect(veil!.unblur).toBe(!HELD_KINDS.includes(veil!.kind));
      }),
    );
  });

  it("gives a held kind, with no unblur, to every frame revealHeld holds, and to no other", () => {
    fc.assert(
      fc.property(frame, pending, blurPolicy, override, (image, checks, blur, policy) => {
        const veil = veilFor(read(image), checks, blur, policy);
        fc.pre(veil != null);
        const held = revealHeld(read(image), checks);
        expect(HELD_KINDS.includes(veil!.kind)).toBe(held);
        if (held) expect(veil!.unblur).toBe(false);
      }),
    );
  });
});
