// The lists types.ts keeps by hand that the wire schema has no type for, held to curator's docs at the pinned commit.
//
// wire.ts already fails the typecheck when POSES, GENDERS, AGE_BRACKETS, ENVIRONMENTS, GARMENTS, NUDENET_LABELS or
// CONTENT_RATINGS differ from the generated unions. The schema carries no default for the exposed set and no rule
// names, so those are read from the imported docs (content/curator, moved with the schema by `make sync-curator`):
// a curator that changes either fails here, in the same PR that moves the pin.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { EXPOSED_LABELS, GUARD_RULES, NUDENET_LABELS, SUGGESTIVE_LABELS } from "./types";

const doc = (name: string) => readFileSync(join(__dirname, "..", "..", "content", "curator", "docs", name), "utf8");

describe("the taxonomy lists cull keeps by hand", () => {
  it("names the exposed classes curator's exposed score starts from", () => {
    const sentence = /exposed score\*\*: the highest score among the (\w+)\s+exposed-nudity classes \(([^)]+)\)/.exec(doc("nudity.md"));
    expect(sentence, "docs/nudity.md no longer lists the default exposed classes in the sentence this reads").not.toBeNull();
    const listed = [...sentence![2].matchAll(/`([A-Z_]+)`/g)].map((match) => match[1]);
    expect([...EXPOSED_LABELS].sort()).toEqual([...listed].sort());
  });

  it("splits the intimate classes into exposed and covered, with none in both", () => {
    // Curator's rating: explicit on an exposed class, else suggestive on a covered intimate one (breast, genitalia,
    // buttocks or anus). Each suggestive class is the covered twin of a class NudeNet also reports exposed.
    expect(SUGGESTIVE_LABELS.filter((label) => (EXPOSED_LABELS as readonly string[]).includes(label))).toEqual([]);
    for (const label of SUGGESTIVE_LABELS) {
      expect(label.endsWith("_COVERED"), label).toBe(true);
      expect(NUDENET_LABELS as readonly string[]).toContain(label.replace(/_COVERED$/, "_EXPOSED"));
    }
    const parts = SUGGESTIVE_LABELS.map((label) => label.replace(/^FEMALE_/, "").replace(/_COVERED$/, "").toLowerCase());
    expect(doc("nudity.md").replace(/\s+/g, " ")).toContain("covered breast, genitalia, buttocks or anus");
    expect([...parts].sort()).toEqual(["anus", "breast", "buttocks", "genitalia"]);
  });

  it("names SingGuard's default rules as curator's policy page does", () => {
    const rules = [...doc("policy-check.md").matchAll(/^\| ([A-Z])\. ([^|]+?) \|/gm)].map((match) => ({ id: match[1], label: `${match[1]}. ${match[2]}` }));
    expect(rules.length, "docs/policy-check.md no longer has the default rules table this reads").toBeGreaterThan(0);
    expect(GUARD_RULES).toEqual(rules);
  });
});
