// Properties of the blur and its veil (lib/chunks.ts shouldBlur and revealHeld, lib/veil.ts veilFor), over
// generated frames rather than the tape's: CLAUDE.md "Must never happen", rows 1 to 3 (argus-cull#192).
import { describe, expect, it } from "vitest";

import { isMinorExposed, NSFW_MISSED, revealHeld, shouldBlur } from "./chunks";
import { blurPolicy, fc, frame, override, pending, pickProfile, PROFILES, withMinorAge, type Frame } from "./pbt";
import { EXPOSED_LABELS } from "./types";
import { veilFor } from "./veil";

type Veiled = Parameters<typeof veilFor>[0];
const read = (image: Frame) => image as unknown as Veiled;

/** The veils the viewer can never lift. */
const HELD_KINDS = ["held", "scanning", "minor"];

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
    const exposed = fc.oneof(fc.constant(0.2), fc.double({ min: 0.2, max: 1, noNaN: true }));
    const reading = fc.tuple(exposed, fc.constantFrom(...EXPOSED_LABELS), fc.boolean()).map(([value, label, byClass]) => (byClass ? { labels: { [label]: value } as Record<string, number>, detections: [] } : { labels: {} as Record<string, number>, exposed_score: value, detections: [] }));
    fc.assert(
      fc.property(frame.chain(withMinorAge), reading, pending, blurPolicy, override, (image, nsfw, checks, blur, policy) => {
        const minor = read({ ...image, nsfw });
        expect(isMinorExposed(minor)).toBe(true);
        expect(revealHeld(minor, checks)).toBe(true);
        expect(shouldBlur(minor, checks, { ...blur, unblurNsfw: true }, policy)).toBe(true);
        expect(veilFor(minor, checks, blur, policy)?.unblur).toBe(false);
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
