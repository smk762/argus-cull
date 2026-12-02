// The opsec gate for imported docs. It fails closed: a hit refuses the import,
// and nothing is redacted. Loopback (127.0.0.1, localhost) and the `.env`
// placeholders (<GPU_HOST>, <LAN_HOST>, ...) are fine, and so is `~/`; anything that names a
// real machine, a home directory or a person is not.

const PATTERNS = [
  // RFC 1918, plus 100.64.0.0/10 (CGNAT), which Tailscale and other overlay networks address hosts in.
  ["private IPv4 address", /\b(?:10\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])|192\.168|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.\d{1,3}\.\d{1,3}\b/g],
  ["link-local IPv4 address", /\b169\.254\.\d{1,3}\.\d{1,3}\b/g],
  ["link-local or unique-local IPv6 address", /\b(?:fe[89ab][0-9a-f]|f[cd][0-9a-f]{2}):[0-9a-f:]*:[0-9a-f:]+\b/gi],
  // A path that names a user. `~/.cache/argus_curator/models` names no one and is how curator's docs say where
  // models download, so a bare `~/` is allowed here (Safelight's copy refuses it; darkroom's docs have none).
  ["home directory path", /(?:\/home\/|\/Users\/|\/root\/)[\w.-]+/g],
  ["server path", /\/(?:srv|mnt|media|var\/www)\/[\w.-]+/g],
  ["email address", /\b[\w.%+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b/gi],
];

/** The private denylist, from the environment (a CI secret, never committed): one term per line or comma. */
export function denylistFromEnv(env = process.env) {
  return (env.OPSEC_DENYLIST ?? "")
    .split(/[\n,]/)
    .map((term) => term.trim())
    .filter(Boolean);
}

const escapeRegExp = (term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Every hit in `text`, as `{ kind, match, line }`. The denylist is matched
 * case-insensitively and its hits never echo the term, so a CI log cannot
 * leak what the secret holds. Nor does a pattern hit that overlaps a
 * denylisted term (an email or a home path on the list, say): its match is
 * withheld too.
 */
export function opsecHits(text, denylist = []) {
  const hits = [];
  const lineOf = (index) => text.slice(0, index).split("\n").length;
  // Matched on the original text, so an index (and the line it gives) never comes
  // from a lowercased copy whose length can differ.
  const secret = [];
  for (const term of denylist) {
    for (const found of text.matchAll(new RegExp(escapeRegExp(term), "giu"))) {
      secret.push([found.index, found.index + found[0].length]);
      hits.push({ kind: "denylisted term", match: "(withheld)", line: lineOf(found.index) });
    }
  }
  const overlapsSecret = (start, end) => secret.some(([from, to]) => start < to && from < end);
  for (const [kind, pattern] of PATTERNS) {
    for (const found of text.matchAll(pattern)) {
      const match = overlapsSecret(found.index, found.index + found[0].length) ? "(withheld)" : found[0];
      hits.push({ kind, match, line: lineOf(found.index) });
    }
  }
  return hits.sort((a, b) => a.line - b.line);
}
