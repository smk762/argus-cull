import { policyVerdicts, resolvedGuard } from "./policies";
import {
  ADULT_CINEMATIC_RULES,
  ADULT_RULE_A,
  GUARD_RULES,
  SUGGESTIVE_LABELS,
  type ContentRating,
  type FilterState,
  type ImageResult,
  type NudeNetLabel,
  type NsfwResult,
  type ScanSummary,
} from "./types";

/**
 * The NudeNet score "Drop exposed nudity" starts at: any exposure NudeNet reports (its 0.2
 * reporting floor; curator's DEFAULT_NSFW_THRESHOLD, darkroom's default). Conservative on
 * purpose: on NudeNet 640m a 0.5 cutoff let through exposed images scored 0.27-0.49
 * (argus-curator#156).
 */
export const DEFAULT_NSFW_THRESHOLD = 0.2;

export function sameMembers(left: readonly string[], right: readonly string[]): boolean {
  const mine = new Set(left);
  const theirs = new Set(right);
  return mine.size === theirs.size && [...mine].every((item) => theirs.has(item));
}

/** Blur until the viewer asks. An exposed score or an unsafe verdict is enough. */
export function isSensitive(image: Pick<ImageResult, "nsfw" | "guard">): boolean {
  if ((image.nsfw?.exposed_score ?? 0) > 0) return true;
  return image.guard != null && !resolvedGuard(image.guard).safe;
}

export function nudeNetLabel(label: string): string {
  return label.toLowerCase().replaceAll("_", " ");
}

/** NudeNet reports nothing under this. Matches the curator's floor for a content rating. */
const REPORTED = 0.2;

/**
 * NudeNet's content rating, the same way the curator derives `content_rating`.
 * `explicit`: an exposed class at or above 0.2. `suggestive`: otherwise a covered
 * intimate class. `safe`: neither. `null`: NudeNet did not check the image.
 */
export function rateContent(nsfw: NsfwResult | null | undefined): ContentRating | null {
  if (nsfw == null) return null;
  if ((nsfw.exposed_score ?? 0) >= REPORTED) return "explicit";
  if (SUGGESTIVE_LABELS.some((label) => (nsfw.labels[label] ?? 0) >= REPORTED)) return "suggestive";
  return "safe";
}

/** The server's `content_rating` when present, else the same derivation from `nsfw`. */
export function contentRating(image: Pick<ImageResult, "content_rating" | "nsfw">): ContentRating | null {
  if ("content_rating" in image && image.content_rating !== undefined) return image.content_rating;
  return rateContent(image.nsfw);
}

/** How many images in the scan have each rating. Unchecked images are not counted. */
export function ratingCounts(results: readonly Pick<ImageResult, "content_rating" | "nsfw">[]): Record<ContentRating, number> {
  const counts = { safe: 0, suggestive: 0, explicit: 0 };
  for (const image of results) {
    const rating = contentRating(image);
    if (rating) counts[rating] += 1;
  }
  return counts;
}

/**
 * The exposed set, sent whenever a threshold is live, even when it is cull's starting selection. argus-cortex
 * owns the default set, so leaving the field out to mean "the default" would apply cortex's set, which can
 * drift from the one EXPOSED_LABELS shows ticked. An empty selection is sent as an empty list for the same
 * reason: leaving it out would filter on cortex's whole set. selectBody turns the threshold off for an empty
 * selection, so it never sends one.
 */
export function exposedLabelsForRequest(filter: FilterState, active: boolean): NudeNetLabel[] | undefined {
  if (!active || filter.nsfwThreshold == null) return undefined;
  return [...filter.nsfwExposedLabels];
}

/** Rules a scan recorded under any of its policies, official or variant, that are not already in the default policy list. */
export function recordedGuardRules(summary: ScanSummary | null, known: readonly string[]): string[] {
  const extra = new Set<string>();
  for (const image of summary?.results ?? []) {
    for (const rule of policyVerdicts(image).flatMap((verdict) => verdict.result.rules)) {
      // The curator's match, so "Drugs" is not taken for rule D the way "D. Drugs" is.
      if (!known.some((name) => ruleMatches(rule, name))) extra.add(rule);
    }
  }
  return [...extra].sort();
}

/** The curator's match: *wanted* names *fired* in full, or by its letter ("A" or "A." for "A. Sexual Content Risk"). */
export function ruleMatches(fired: string, wanted: string): boolean {
  const a = fired.trim().toLowerCase();
  const b = wanted.trim().toLowerCase();
  return a === b || a.startsWith(`${b.replace(/\.$/, "")}.`);
}

/**
 * Images per rule: an image counts once for a rule when any policy's verdict
 * on it is unsafe and names that rule, as the Rules filter tests it.
 */
export function guardRuleCounts(results: readonly ImageResult[], rules: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const image of results) {
    const fired = policyVerdicts(image).flatMap((verdict) => (verdict.result.safe ? [] : verdict.result.rules));
    if (fired.length === 0) continue;
    for (const rule of rules) if (fired.some((name) => ruleMatches(name, rule))) counts.set(rule, (counts.get(rule) ?? 0) + 1);
  }
  return counts;
}

/** The name a rule letter has under the policy *summary* was judged by. */
export function guardRuleLabel(id: string, summary: ScanSummary | null): string {
  return ruleLabelUnder(id, summary?.guard_config?.policy ?? null);
}

/** The name a rule letter has under the named policy. */
export function ruleLabelUnder(id: string, policy: string | null): string {
  if (id === "A" && policy === "adult") return ADULT_RULE_A;
  if (policy === "adult-cinematic" && id in ADULT_CINEMATIC_RULES) return ADULT_CINEMATIC_RULES[id];
  return GUARD_RULES.find((rule) => rule.id === id)?.label ?? id;
}
