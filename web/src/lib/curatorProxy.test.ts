// The page server's curator proxy: which calls it takes, from whom, and when it sends the service token.
import { describe, expect, it, vi } from "vitest";

import { curatorAuthHeaders, isProxiedRead, isProxiedWrite, plaintextCredentialHost, proxyCuratorRead, proxyCuratorWrite, type Send, type Upstream } from "./curatorProxy";

const TOKEN = "made-up-token-value";

function pageRequest(method: string, path: string, init: { body?: string; headers?: Record<string, string> } = {}): Request {
  return new Request(`http://cull.test/api/curator${path}`, {
    method,
    body: init.body,
    headers: { host: "cull.test", origin: "http://cull.test", "sec-fetch-site": "same-origin", ...init.headers },
  });
}

function recorder(reply: () => Response = () => Response.json({ ok: true })): { send: Send; calls: Array<{ url: string; init: Upstream }> } {
  const calls: Array<{ url: string; init: Upstream }> = [];
  return {
    calls,
    send: async (url, init) => {
      calls.push({ url, init });
      return reply();
    },
  };
}

describe("isProxiedWrite", () => {
  it("takes the curator writes the page makes", () => {
    for (const [method, path] of [
      ["POST", "/scan/folder/stream"],
      ["POST", "/scan/abc123/cancel"],
      ["POST", "/scan/abc123/delete"],
      ["POST", "/scan/abc123/select"],
      ["POST", "/scans/purge"],
      ["POST", "/export/stream"],
      ["DELETE", "/scan/abc123"],
    ]) {
      expect(isProxiedWrite(method, path), `${method} ${path}`).toBe(true);
    }
  });

  it("refuses everything else, so it is no open relay", () => {
    for (const [method, path] of [
      ["GET", "/scans"],
      ["POST", "/upload"],
      ["POST", "/faces"],
      ["POST", "/scan/folder"],
      ["POST", "/export"],
      ["DELETE", "/scans/purge"],
      ["POST", "/scan/a/b/cancel"],
      ["PUT", "/scan/abc123"],
    ]) {
      expect(isProxiedWrite(method, path), `${method} ${path}`).toBe(false);
    }
  });

  it("refuses a dot segment where the scan id goes, which the sender's URL would resolve onto another route", () => {
    for (const [method, path] of [
      ["DELETE", "/scan/.."],
      ["DELETE", "/scan/."],
      ["DELETE", "/scan/%2e%2e"],
      ["POST", "/scan/../cancel"],
      ["POST", "/scan/../select"],
      ["POST", "/scan/../delete"],
      ["POST", "/scan/%2E%2e/delete"],
      ["POST", "/scan/.%2e/cancel"],
      ["POST", "/scan/.\t./cancel"],
      ["DELETE", "/scan/..\\..\\scans"],
      ["DELETE", "/scan/..%2f..%2Fscans"],
      ["POST", "/scan/a%2F..%2Fexport/select"],
    ]) {
      expect(isProxiedWrite(method, path), `${method} ${JSON.stringify(path)}`).toBe(false);
    }
    // Ids that only look like one stay ids.
    for (const id of ["...", "..a", "a..", ".hidden", "v1.2", "%2e%2e%2e"]) {
      expect(isProxiedWrite("DELETE", `/scan/${id}`), id).toBe(true);
      expect(isProxiedWrite("POST", `/scan/${id}/select`), id).toBe(true);
    }
  });
});

describe("plaintextCredentialHost (cortex net.plaintext_credential_host)", () => {
  it("lets https and loopback through", () => {
    expect(plaintextCredentialHost("https://curator.example:8101")).toBeNull();
    expect(plaintextCredentialHost("http://localhost:8101")).toBeNull();
    expect(plaintextCredentialHost("http://127.0.0.1:8101")).toBeNull();
    expect(plaintextCredentialHost("http://[::1]:8101")).toBeNull();
    // WHATWG URL rewrites [::ffff:127.0.0.1] to ::ffff:7f00:1. That is still 127.0.0.0/8.
    expect(plaintextCredentialHost("http://[::ffff:127.0.0.1]:8101")).toBeNull();
    expect(plaintextCredentialHost("http://[::ffff:127.0.0.0]:8101")).toBeNull();
    expect(plaintextCredentialHost("http://[::ffff:127.255.255.255]:8101")).toBeNull();
    expect(plaintextCredentialHost("http://[::ffff:127.1.2.3]:8101")).toBeNull();
    expect(plaintextCredentialHost("http://[::ffff:7f00:1]:8101")).toBeNull();
  });

  it("still withholds the token from an IPv4-mapped address outside 127.0.0.0/8", () => {
    expect(plaintextCredentialHost("http://[::ffff:8.8.8.8]:8101")).toBe("[::ffff:808:808]:8101");
    expect(plaintextCredentialHost("http://[::ffff:203.0.113.10]:8101")).toBe("[::ffff:cb00:710a]:8101");
  });

  it("names a plain-http host that is not listed", () => {
    expect(plaintextCredentialHost("http://argus-curator:8101")).toBe("argus-curator:8101");
    expect(plaintextCredentialHost("http://203.0.113.10")).toBe("203.0.113.10:80");
    expect(plaintextCredentialHost("http://localhost.example:8101")).toBe("localhost.example:8101");
  });

  it("lets a listed host through, by host or host:port", () => {
    expect(plaintextCredentialHost("http://argus-curator:8101", "argus-curator:8101")).toBeNull();
    expect(plaintextCredentialHost("http://argus-curator:8101", " other , argus-curator ")).toBeNull();
    expect(plaintextCredentialHost("http://argus-curator:8101", "argus-curator:9999")).toBe("argus-curator:8101");
    expect(plaintextCredentialHost("http://argus-curator:8101", "http://argus-curator:8101")).toBeNull();
    expect(plaintextCredentialHost("http://argus-curator:8101", "https://argus-curator:8101")).toBe("argus-curator:8101");
  });
});

describe("curatorAuthHeaders", () => {
  it("sends nothing without a token", () => {
    expect(curatorAuthHeaders("http://localhost:8101/x", {})).toEqual({ headers: {}, withheld: null });
    expect(curatorAuthHeaders("http://localhost:8101/x", { ARGUS_CURATOR_API_TOKEN: "  " })).toEqual({ headers: {}, withheld: null });
  });

  it("sends the token to loopback, https and a listed host, and withholds it elsewhere", () => {
    const env = { ARGUS_CURATOR_API_TOKEN: TOKEN };
    expect(curatorAuthHeaders("http://localhost:8101/x", env).headers).toEqual({ Authorization: `Bearer ${TOKEN}` });
    expect(curatorAuthHeaders("http://[::ffff:127.0.0.1]:8101/x", env).headers).toEqual({ Authorization: `Bearer ${TOKEN}` });
    expect(curatorAuthHeaders("https://curator.example/x", env).headers).toEqual({ Authorization: `Bearer ${TOKEN}` });
    expect(curatorAuthHeaders("http://argus-curator:8101/x", env)).toEqual({ headers: {}, withheld: "argus-curator:8101" });
    expect(curatorAuthHeaders("http://argus-curator:8101/x", { ...env, ARGUS_PLAIN_HTTP_KEY_HOSTS: "argus-curator:8101," }).headers).toEqual({
      Authorization: `Bearer ${TOKEN}`,
    });
  });
});

describe("proxyCuratorWrite", () => {
  const env = { ARGUS_CURATOR_API_TOKEN: TOKEN, ARGUS_CURATOR_URL: "http://argus-curator:8101/", ARGUS_PLAIN_HTTP_KEY_HOSTS: "argus-curator:8101", ARGUS_CURATOR_CORS_ORIGINS: "http://localhost:3000, http://cull.test/" };

  it("reads the listed origins from the old name only while the new one is blank", async () => {
    const status = async (origins: Record<string, string>) =>
      (await proxyCuratorWrite(pageRequest("DELETE", "/scan/abc"), { ...env, ARGUS_CURATOR_CORS_ORIGINS: "", ...origins }, recorder().send)).status;
    expect(await status({ CURATOR_CORS_ORIGINS: "http://cull.test" })).toBe(200);
    expect(await status({ CURATOR_CORS_ORIGINS: "http://cull.test", ARGUS_CURATOR_CORS_ORIGINS: "http://other.test" })).toBe(403);
    expect(await status({})).toBe(403);
  });

  it("forwards a page write to ARGUS_CURATOR_URL with the token and the body", async () => {
    const { send, calls } = recorder();
    const response = await proxyCuratorWrite(
      pageRequest("POST", "/scan/abc/select", { body: '{"min_score":0.5}', headers: { "content-type": "application/json" } }),
      env,
      send,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("http://argus-curator:8101/scan/abc/select");
    expect(calls[0].init.method).toBe("POST");
    expect(calls[0].init.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(calls[0].init.headers["Content-Type"]).toBe("application/json");
    expect(new TextDecoder().decode(calls[0].init.body!)).toBe('{"min_score":0.5}');
  });

  it("forwards a DELETE and a bodiless POST without a body", async () => {
    const { send, calls } = recorder();
    await proxyCuratorWrite(pageRequest("DELETE", "/scan/abc"), env, send);
    await proxyCuratorWrite(pageRequest("POST", "/scans/purge"), env, send);
    expect(calls.map((c) => [c.init.method, c.url, c.init.body, c.init.headers["Content-Type"]])).toEqual([
      ["DELETE", "http://argus-curator:8101/scan/abc", null, undefined],
      ["POST", "http://argus-curator:8101/scans/purge", null, undefined],
    ]);
  });

  it("streams the curator's reply back with its status, unbuffered", async () => {
    const sse = "event: progress\ndata: {}\n\n";
    const { send } = recorder(() => new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } }));
    const response = await proxyCuratorWrite(pageRequest("POST", "/scan/folder/stream", { body: "{}" }), env, send);
    expect(response.headers.get("content-type")).toBe("text/event-stream");
    expect(response.headers.get("cache-control")).toContain("no-transform");
    expect(await response.text()).toBe(sse);

    const refused = recorder(() => Response.json({ detail: "invalid token" }, { status: 401 }));
    const denied = await proxyCuratorWrite(pageRequest("POST", "/scans/purge"), env, refused.send);
    expect(denied.status).toBe(401);
    expect(await denied.json()).toEqual({ detail: "invalid token" });
  });

  it("keeps the token back over plain http to an unlisted curator", async () => {
    const { send, calls } = recorder();
    await proxyCuratorWrite(pageRequest("POST", "/scans/purge"), { ...env, ARGUS_PLAIN_HTTP_KEY_HOSTS: "" }, send);
    expect(calls[0].init.headers.Authorization).toBeUndefined();
  });

  it("refuses a route the page does not write, without calling the curator", async () => {
    const { send, calls } = recorder();
    const response = await proxyCuratorWrite(pageRequest("POST", "/upload", { body: "{}" }), env, send);
    expect(response.status).toBe(404);
    expect(calls).toHaveLength(0);
  });

  it("refuses a write from another origin, or with no origin, without calling the curator", async () => {
    const { send, calls } = recorder();
    const cases: Array<Record<string, string>> = [
      { origin: "http://evil.test", "sec-fetch-site": "cross-site" },
      { origin: "http://evil.test", "sec-fetch-site": "" },
      { origin: "http://cull.test", "sec-fetch-site": "same-site" },
      { origin: "null" },
    ];
    for (const headers of cases) {
      const request = new Request("http://cull.test/api/curator/scans/purge", { method: "POST", headers: { host: "cull.test", ...headers } });
      expect((await proxyCuratorWrite(request, env, send)).status, JSON.stringify(headers)).toBe(403);
    }
    const bare = new Request("http://cull.test/api/curator/scans/purge", { method: "POST", headers: { host: "cull.test" } });
    expect((await proxyCuratorWrite(bare, env, send)).status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it("refuses a DNS name that is not a listed origin, as under DNS rebinding, and takes localhost and IP addresses", async () => {
    const status = async (origin: string, extra: Record<string, string> = {}) => {
      const headers = { host: new URL(origin).host, origin, "sec-fetch-site": "same-origin", ...extra };
      const { send } = recorder();
      return (await proxyCuratorWrite(new Request(`${origin}/api/curator/scans/purge`, { method: "POST", headers }), env, send)).status;
    };
    expect(await status("http://evil.test:3000")).toBe(403);
    expect(await status("http://evil.test:3000", { "x-forwarded-host": "cull.test" })).toBe(403);
    // Another port or scheme of a listed name is another origin.
    expect(await status("https://cull.test")).toBe(403);
    for (const origin of ["http://cull.test", "http://localhost:3100", "http://203.0.113.10:3000", "http://[::1]:3000"]) {
      expect(await status(origin), origin).toBe(200);
    }
  });

  it("answers 502 naming the variable, not the URL, when the curator is unreachable", async () => {
    const send: Send = async () => {
      throw Object.assign(new Error("connect ECONNREFUSED 10.0.0.5:8101"), { code: "ECONNREFUSED" });
    };
    const response = await proxyCuratorWrite(pageRequest("POST", "/scans/purge"), env, send);
    expect(response.status).toBe(502);
    const { detail } = (await response.json()) as { detail: string };
    expect(detail).toContain("ARGUS_CURATOR_URL");
    expect(detail).toContain("ECONNREFUSED");
    expect(detail).not.toContain("argus-curator:8101");
    expect(detail).not.toContain("10.0.0.5");
  });

  it("refuses an oversized body", async () => {
    const { send, calls } = recorder();
    const response = await proxyCuratorWrite(pageRequest("POST", "/scan/abc/delete", { body: "x".repeat(4 * 1024 * 1024 + 1) }), env, send);
    expect(response.status).toBe(413);
    expect(calls).toHaveLength(0);
  });

  it("stops reading a chunked body, which names no length, at the cap", async () => {
    const { send, calls } = recorder();
    // 64 MiB in 1 MiB chunks: far past the 4 MiB cap, yet finite, so a proxy that buffers the whole body before
    // checking it fails the `pulled` assertion instead of exhausting the test worker's memory.
    let pulled = 0;
    const oversized = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(1024 * 1024));
        if (pulled === 64) controller.close();
      },
    });
    const init = { method: "POST", body: oversized, duplex: "half", headers: { host: "cull.test", origin: "http://cull.test" } } as RequestInit;
    expect((await proxyCuratorWrite(new Request("http://cull.test/api/curator/scan/abc/delete", init), env, send)).status).toBe(413);
    expect(calls).toHaveLength(0);
    expect(pulled).toBeLessThan(10);
  });
});

describe("isProxiedRead", () => {
  it("takes the curator reads the page makes, and nothing else", () => {
    for (const path of ["/health", "/detectors", "/guard/policies", "/folders", "/scans", "/scan/abc123", "/thumb", "/image"]) {
      expect(isProxiedRead(path), path).toBe(true);
    }
    for (const path of ["", "/", "/docs", "/openapi.json", "/image/", "/images", "/scan", "/scan/", "/scan/a/b", "/scan/..", "/scan/%2e%2e", "/scan/..\\scans", "/scan/..%2fdocs", "/scan/x%2Fy", "/scan/x%5Cy", "/scan/x%\t2fy", "//image", "/constructor"]) {
      expect(isProxiedRead(path), path).toBe(false);
    }
  });
});

describe("proxyCuratorRead", () => {
  const env = { ARGUS_CURATOR_API_TOKEN: TOKEN, ARGUS_CURATOR_URL: "http://argus-curator:8101/", ARGUS_PLAIN_HTTP_KEY_HOSTS: "argus-curator:8101", ARGUS_CURATOR_CORS_ORIGINS: "http://localhost:3000, https://cull.test/, http://cull.test:3000" };
  const read = (path: string, headers: Record<string, string> = {}, method = "GET") =>
    new Request(`http://localhost:3000/api/curator${path}`, { method, headers: { host: "localhost:3000", ...headers } });

  it("sends an image read on with its query, and with the token in the header alone", async () => {
    const { send, calls } = recorder(() => new Response("bytes", { headers: { "content-type": "image/webp", "x-other": "1" } }));
    const response = await proxyCuratorRead(read("/thumb?path=set%2Fa%26b.jpg&scan_id=s"), env, send);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("http://argus-curator:8101/thumb?path=set%2Fa%26b.jpg&scan_id=s");
    expect(calls[0].init).toMatchObject({ method: "GET", body: null, headers: { Accept: "*/*" } });
    expect(calls[0].init.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("bytes");
    expect(Object.fromEntries(response.headers)).toEqual({
      "cache-control": "private, no-cache",
      "content-security-policy": "default-src 'none'; sandbox",
      "content-type": "image/webp",
      "cross-origin-resource-policy": "same-origin",
      "x-content-type-options": "nosniff",
    });
  });

  it("sends the token for the two image routes and no other read", async () => {
    const { send, calls } = recorder();
    const reads = ["/thumb?path=a.jpg", "/image?path=a.jpg", "/health", "/detectors", "/guard/policies", "/folders", "/scans", "/scan/abc"];
    for (const path of reads) await proxyCuratorRead(read(path), env, send);
    expect(calls.map((c) => c.init.headers.Authorization)).toEqual([`Bearer ${TOKEN}`, `Bearer ${TOKEN}`, ...Array(6).fill(undefined)]);
    expect(calls.map((c) => c.url).join()).not.toContain(TOKEN);
  });

  it("sends no Authorization with no token set, nor over plain http to an unlisted curator, nor the browser's own", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { send, calls } = recorder();
    for (const other of [{ ARGUS_CURATOR_API_TOKEN: "" }, { ARGUS_CURATOR_URL: "http://curator.example:8101", ARGUS_PLAIN_HTTP_KEY_HOSTS: "" }]) {
      const request = read("/image?path=a.jpg", { authorization: "Bearer from-the-browser" });
      expect((await proxyCuratorRead(request, { ...env, ...other }, send)).status).toBe(200);
    }
    expect(calls.map((c) => c.init.headers.Authorization)).toEqual([undefined, undefined]);
    expect(JSON.stringify(warn.mock.calls)).not.toContain(TOKEN);
    warn.mockRestore();
  });

  it("hands back the curator's own refusals, with the token in neither the headers nor the body", async () => {
    for (const status of [401, 403, 404, 503]) {
      const { send, calls } = recorder(() => Response.json({ detail: `refused ${status}` }, { status }));
      const response = await proxyCuratorRead(read("/thumb?path=a.jpg"), env, send);
      expect(calls[0].init.headers.Authorization).toBe(`Bearer ${TOKEN}`);
      expect(response.status).toBe(status);
      expect(JSON.stringify([...response.headers]) + (await response.clone().text())).not.toContain(TOKEN);
      expect(await response.json()).toEqual({ detail: `refused ${status}` });
    }
  });

  it("keeps a stricter cache rule from the curator", async () => {
    const { send } = recorder(() => new Response("bytes", { headers: { "cache-control": "no-store" } }));
    expect((await proxyCuratorRead(read("/image?path=a.jpg"), env, send)).headers.get("cache-control")).toBe("private, no-store");
  });

  it("hands back the curator's refusal of an under-18 frame", async () => {
    const { send } = recorder(() => Response.json({ detail: "This image stays blurred." }, { status: 403 }));
    const response = await proxyCuratorRead(read("/image?path=a.jpg"), env, send);
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ detail: "This image stays blurred." });
  });

  it("refuses a route the page does not read, without calling the curator", async () => {
    const { send, calls } = recorder();
    expect((await proxyCuratorRead(read("/openapi.json"), env, send)).status).toBe(404);
    expect((await proxyCuratorRead(read("/image", {}, "HEAD"), env, send)).status).toBe(404);
    expect(calls).toHaveLength(0);
  });

  it("refuses a DNS name that is not a listed origin's, as under DNS rebinding", async () => {
    const { send, calls } = recorder();
    const status = async (headers: Record<string, string>) => (await proxyCuratorRead(read("/image?path=a.jpg", headers), env, send)).status;
    const refused: Array<Record<string, string>> = [
      { host: "evil.test:3000" },
      { host: "evil.test:3000", "sec-fetch-site": "same-origin" },
      // A rebound page's own script may set this one.
      { host: "evil.test:3000", "x-forwarded-host": "cull.test" },
      { host: "localhost:3000", "x-forwarded-host": "evil.test" },
      { host: "cull.test:4000" },
      { host: "localhost.evil.test" },
      { host: "" },
    ];
    for (const headers of refused) {
      expect(await status(headers), JSON.stringify(headers)).toBe(403);
    }
    expect(calls).toHaveLength(0);
    const taken: Array<Record<string, string>> = [{ host: "localhost:3100" }, { host: "203.0.113.10:3000" }, { host: "[::1]:3000" }, { host: "cull.test" }, { host: "CULL.test:3000" }, { host: "localhost:3000", "x-forwarded-host": "cull.test, inner" }];
    for (const headers of taken) {
      expect(await status(headers), JSON.stringify(headers)).toBe(200);
    }
  });

  it("refuses another site's request, and takes an image opened in a tab", async () => {
    const { send } = recorder();
    const status = async (site: string) => (await proxyCuratorRead(read("/image?path=a.jpg", { "sec-fetch-site": site }), env, send)).status;
    expect(await status("cross-site")).toBe(403);
    expect(await status("same-site")).toBe(403);
    expect(await status("same-origin")).toBe(200);
    expect(await status("none")).toBe(200);
  });

  it("logs a failed read, but not one the browser gave up on", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fail: Send = async () => {
      throw new Error("gone");
    };
    await proxyCuratorRead(new Request(read("/health"), { signal: AbortSignal.abort() }), env, fail);
    expect(warn).not.toHaveBeenCalled();
    await proxyCuratorRead(read("/health"), env, fail);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("answers 502 naming the variable when the curator is unreachable", async () => {
    const response = await proxyCuratorRead(read("/health"), env, async () => {
      throw Object.assign(new Error("connect ECONNREFUSED 10.0.0.5:8101"), { code: "ECONNREFUSED" });
    });
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain("10.0.0.5");
  });
});
