import { existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import * as route from "@/app/api/curator/[...path]/route.live";

type Proxy = (request: Request) => Response | undefined;

/** The live server's order: the proxy file, when there is one, then the route it lets the request through to. */
async function serve(request: Request): Promise<Response> {
  const file = fileURLToPath(new URL("../proxy.live.ts", import.meta.url));
  const proxy = existsSync(file) ? ((await import(/* @vite-ignore */ file)) as { proxy: Proxy }).proxy : null;
  const handlers = route as unknown as Record<string, ((request: Request) => Promise<Response>) | undefined>;
  return proxy?.(request) ?? handlers[request.method]?.(request) ?? new Response(null, { status: 405 });
}

let curator: Server;
let received: Array<string | undefined>;

beforeEach(async () => {
  received = [];
  curator = createServer((request, reply) => {
    received.push(request.headers.authorization);
    reply.end("{}");
  });
  await new Promise<void>((resolve) => curator.listen(0, "127.0.0.1", resolve));
  vi.stubEnv("ARGUS_CURATOR_URL", `http://127.0.0.1:${(curator.address() as AddressInfo).port}`);
  vi.stubEnv("ARGUS_CURATOR_API_TOKEN", "service-token");
  vi.stubEnv("CULL_PASSWORD", "s3cret");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await new Promise((resolve) => curator.close(resolve));
});

/** A script's export request, with the headers a browser on the page would send. */
function forged(extra: Record<string, string> = {}): Request {
  const headers = { host: "192.0.2.7:3000", origin: "http://192.0.2.7:3000", "sec-fetch-site": "same-origin", ...extra };
  return new Request("http://192.0.2.7:3000/api/curator/export/stream", { method: "POST", headers, body: "{}" });
}

it("sends the curator nothing for a script that forges the page's headers but has no password", async () => {
  expect((await serve(forged())).status).toBe(401);
  expect(received).toEqual([]);
});

it("sends the write on with the curator's token, not the password, once it is given", async () => {
  const reply = await serve(forged({ authorization: `Basic ${Buffer.from("me:s3cret").toString("base64")}` }));
  await reply.text();
  expect(reply.status).toBe(200);
  expect(received).toEqual(["Bearer service-token"]);
});

it("gives a source image only to a request with the password, and sends the curator's token for it, not the password", async () => {
  const image = (headers: Record<string, string> = {}) => new Request("http://192.0.2.7:3000/api/curator/image?path=a.jpg", { headers: { host: "192.0.2.7:3000", ...headers } });
  expect((await serve(image())).status).toBe(401);
  expect(received).toEqual([]);
  const reply = await serve(image({ authorization: `Basic ${Buffer.from("me:s3cret").toString("base64")}` }));
  await reply.text();
  expect(reply.status).toBe(200);
  expect(received).toEqual(["Bearer service-token"]);
});
