/* The page's one shared password, CULL_PASSWORD: HTTP Basic auth, checked by src/proxy.live.ts before anything is
served. The browser asks for it and sends it with every request to this server, so there is no login page, session or
cookie. A stopgap until the suite has one login for every Argus page (docs/adr/0013). It covers the curator's
scans and images as the page's server hands them on (docs/adr/0014), not the curator's own port. */

import { createHash, timingSafeEqual } from "node:crypto";

export const PASSWORD_VAR = "CULL_PASSWORD";

/** The password in an `Authorization: Basic` header (any user name), or null. */
function basicPassword(header: string | null): string | null {
  const found = /^basic +([a-z0-9+/]+=*) *$/i.exec(header ?? "");
  if (!found) return null;
  const pair = Buffer.from(found[1], "base64").toString("utf8");
  const colon = pair.indexOf(":");
  return colon < 0 ? null : pair.slice(colon + 1);
}

/** Digests, so timingSafeEqual gets equal lengths and the time taken says nothing about the password's. */
function same(a: string, b: string): boolean {
  const digest = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(digest(a), digest(b));
}

/** The 401 for a request without the password, or null to let it through. No password set lets everything through. */
export function refuseWithoutPassword(headers: Headers, env: Record<string, string | undefined>): Response | null {
  const password = env[PASSWORD_VAR];
  if (!password) return null;
  const given = basicPassword(headers.get("authorization"));
  if (given !== null && same(given, password)) return null;
  return Response.json(
    { detail: `this page needs its password (${PASSWORD_VAR})` },
    { status: 401, headers: { "WWW-Authenticate": 'Basic realm="Argus Cull", charset="UTF-8"', "Cache-Control": "no-store" } },
  );
}
