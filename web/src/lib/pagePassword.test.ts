import { afterEach, describe, expect, it, vi } from "vitest";

import * as entry from "@/proxy.live";

const PASSWORD = "correct:hörse battery";
const basic = (user: string, password: string) => `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;

function ask(authorization?: string, path = "/api/curator/scan/folder/stream", extra: Record<string, string> = {}): Response | undefined {
  const headers = { ...extra, ...(authorization === undefined ? {} : { authorization }) };
  return entry.proxy(new Request(`http://localhost:3000${path}`, { method: "POST", headers }));
}

afterEach(() => vi.unstubAllEnvs());

describe("the page password", () => {
  it("lets every request through when none is set", () => {
    for (const unset of [undefined, ""]) {
      vi.stubEnv("CULL_PASSWORD", unset);
      expect(ask()).toBeUndefined();
    }
  });

  it("refuses a request without it, and asks the browser for it", async () => {
    vi.stubEnv("CULL_PASSWORD", PASSWORD);
    for (const path of ["/", "/api/labels?folder=x", "/api/curator/export/stream", "/_next/static/a.js"]) {
      const reply = ask(undefined, path);
      expect(reply?.status).toBe(401);
      expect(reply?.headers.get("www-authenticate")).toMatch(/^Basic /);
      expect(await reply?.text()).not.toContain(PASSWORD);
    }
  });

  it("does not take the page's own origin for the password", () => {
    // What a non-browser client could forge to pass sameOrigin() and borrow the curator's token.
    vi.stubEnv("CULL_PASSWORD", PASSWORD);
    const forged = { host: "localhost:3000", origin: "http://localhost:3000", "sec-fetch-site": "same-origin" };
    expect(ask(undefined, undefined, forged)?.status).toBe(401);
  });

  it("refuses a wrong or malformed one", () => {
    vi.stubEnv("CULL_PASSWORD", PASSWORD);
    const noColon = `Basic ${Buffer.from(PASSWORD.replace(":", "")).toString("base64")}`;
    for (const header of ["", "Basic", "Basic !!", noColon, `Bearer ${PASSWORD}`, basic("", ""), basic(PASSWORD, ""), basic("a", "correct"), basic("a", `${PASSWORD} `)]) {
      expect(ask(header)?.status, header).toBe(401);
    }
  });

  it("takes the right one under any user name", () => {
    vi.stubEnv("CULL_PASSWORD", PASSWORD);
    for (const user of ["", "cull"]) expect(ask(basic(user, PASSWORD))).toBeUndefined();
    expect(ask(basic("a", PASSWORD).replace("Basic", "basic"))).toBeUndefined();
  });

  it("covers every path: the proxy has no matcher to leave one out", () => {
    expect(Object.keys(entry)).toEqual(["proxy"]);
  });
});
