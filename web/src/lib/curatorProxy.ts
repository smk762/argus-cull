/* The page's calls to the curator, sent on by this page's server: writes and images with the curator's service token, other reads without.

argus-curator (argus-cortex 0.20, cortex ADR-0012) wants `Authorization: Bearer $ARGUS_CURATOR_API_TOKEN` on every
route that is not GET, HEAD or OPTIONS. The browser must never hold that token, so the page sends its writes to
`/api/curator/...` on its own server (src/app/api/curator/[...path]/route.live.ts), which adds the header and passes
the curator's reply, SSE streams included, straight back. Reads (health, scans, thumbnails, images) take the same way,
so that CULL_PASSWORD covers the source images and the curator's port can stay on loopback (docs/adr/0014). The two
that send image bytes carry the token too: a newer curator asks for it (curator ADR 0017, docs/adr/0015). */

/** The page server's route prefix for curator calls. */
export const PROXY_PREFIX = "/api/curator";

/** The curator's service-token variable (cortex `peers.peer_token_env("curator")`). */
export const TOKEN_VAR = "ARGUS_CURATOR_API_TOKEN";
/** Plain-http hosts a token may be sent to (cortex `net.PLAIN_HTTP_KEY_HOSTS_VAR`). */
export const PLAIN_HTTP_KEY_HOSTS_VAR = "ARGUS_PLAIN_HTTP_KEY_HOSTS";
/** Where this page's server reaches the curator: the suite-wide peer URL name (cortex `peers.peer_env`). */
export const URL_VAR = "ARGUS_CURATOR_URL";
export const DEFAULT_SERVER_URL = "http://localhost:8101";
/** The page origins the curator takes calls from; a page opened by a DNS name must be in it to write. */
export const ORIGINS_VAR = "ARGUS_CURATOR_CORS_ORIGINS";
/** Its older name, read when the new one is unset or blank, as the curator does. */
const OLD_ORIGINS_VAR = "CURATOR_CORS_ORIGINS";

/** Request bodies are small JSON (a scan request, a filter, a list of paths). */
export const MAX_BODY_BYTES = 4 * 1024 * 1024;

/** The curator writes the page makes, and no others: the proxy is not an open relay to the curator. */
const WRITE_ROUTES: ReadonlyArray<readonly [string, RegExp]> = [
  ["POST", /^\/scan\/folder\/stream$/],
  ["POST", /^\/scan\/[^/]+\/(?:cancel|delete|select)$/],
  ["POST", /^\/scans\/purge$/],
  ["POST", /^\/export\/stream$/],
  ["DELETE", /^\/scan\/[^/]+$/],
];

/** The curator reads the page makes, and no others. */
const READ_ROUTES: ReadonlySet<string> = new Set(["/health", "/detectors", "/guard/policies", "/folders", "/scans", "/thumb", "/image"]);

/** The reads that carry the token: the two a newer curator asks it for. No other read needs it, so no other gets it. */
const IMAGE_ROUTES: ReadonlySet<string> = new Set(["/thumb", "/image"]);

/** True when *id* can name a scan: one path segment the sender's `new URL()` leaves as one segment of its own.

That parser resolves `.` and `..`, written plainly or as `%2e`, after dropping tabs and newlines and trimming
control characters and spaces, and it reads a backslash as a slash. So `/scan/../cancel` would reach the curator as
`/cancel`, and `DELETE /scan/..` as `DELETE /`: routes outside the list, with the token. An encoded slash is refused too: whatever decodes
it upstream would see two segments. */
function isScanId(id: string): boolean {
  if (id.includes("\\")) return false;
  const read = id.replace(/[\u0000-\u0020]/g, "").replace(/%2e/gi, ".");
  return read !== "." && read !== ".." && !/%(?:2f|5c)/i.test(read);
}

export function isProxiedWrite(method: string, path: string): boolean {
  if (!WRITE_ROUTES.some(([m, pattern]) => m === method && pattern.test(path))) return false;
  const [, first, second] = path.split("/");
  return first !== "scan" || isScanId(second);
}

export function isProxiedRead(path: string): boolean {
  const scan = /^\/scan\/([^/]+)$/.exec(path);
  return scan ? isScanId(scan[1]) : READ_ROUTES.has(path);
}

/** Where the browser sends a curator call: this page's own server. */
export function proxyUrl(path: string): string {
  return `${PROXY_PREFIX}${path}`;
}

function isLoopback(host: string): boolean {
  // As cortex's net._is_loopback: "localhost" itself, 127.0.0.0/8, ::1 and ::ffff:127.x. Nothing is resolved.
  const h = host.replace(/^\[|\]$/g, "");
  if (h === "localhost") return true;
  if (/^127(?:\.\d{1,3}){3}$/.test(h)) return true;
  if (h === "::1" || /^(?:0{1,4}:){7}0{0,3}1$/.test(h)) return true;
  // Dotted form, plus the hex form WHATWG URL normalisation produces: [::ffff:127.0.0.1] becomes ::ffff:7f00:1.
  // Python's ipaddress treats both as loopback; the dotted pattern never matches a parsed URL.
  return /^::ffff:127(?:\.\d{1,3}){3}$/.test(h) || /^::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4}$/.test(h);
}

function listed(host: string, port: string, allow: string): boolean {
  for (const raw of allow.split(",")) {
    const entry = raw.trim().toLowerCase().replace(/\.$/, "");
    if (!entry) continue;
    let h: string;
    let p: string;
    if (entry.includes("://")) {
      let url: URL;
      try {
        url = new URL(entry);
      } catch {
        continue;
      }
      if (url.protocol !== "http:") continue;
      if (url.hostname.replace(/^\[|\]$/g, "") === host && (url.port || "80") === port) return true;
      continue;
    }
    if (entry.startsWith("[")) {
      const close = entry.indexOf("]");
      h = entry.slice(1, close);
      p = entry.slice(close + 1).replace(/^:/, "");
    } else if (entry.split(":").length === 2) {
      [h, p] = entry.split(":");
    } else {
      [h, p] = [entry, ""];
    }
    if (h === host && (!p || p === port)) return true;
  }
  return false;
}

/** `host:port` when *url* is plain http to a host neither loopback nor listed, else null: cortex's
`net.plaintext_credential_host`, so the token is kept back on the same URLs a Python caller keeps it back on. */
export function plaintextCredentialHost(url: string, allow: string = ""): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "?";
  }
  if (parsed.protocol !== "http:") return null;
  const host = parsed.hostname.toLowerCase().replace(/\.$/, "").replace(/^\[|\]$/g, "");
  const port = parsed.port || "80";
  if (isLoopback(host) || listed(host, port, allow)) return null;
  return host.includes(":") ? `[${host}]:${port}` : `${host}:${port}`;
}

type Env = Record<string, string | undefined>;

/** The curator base URL this page's server calls. */
export function serverCuratorUrl(env: Env): string {
  return (env[URL_VAR]?.trim() || DEFAULT_SERVER_URL).replace(/\/$/, "");
}

/** `{ Authorization: "Bearer …" }` for a call to *url*, or `{}`: cortex's `peers.peer_auth_headers("curator", url)`
over this server's environment. `withheld` names the host when a set token was kept back over plain http. */
export function curatorAuthHeaders(url: string, env: Env): { headers: Record<string, string>; withheld: string | null } {
  const token = env[TOKEN_VAR]?.trim();
  if (!token) return { headers: {}, withheld: null };
  const plaintext = plaintextCredentialHost(url, env[PLAIN_HTTP_KEY_HOSTS_VAR] ?? "");
  if (plaintext) return { headers: {}, withheld: plaintext };
  return { headers: { Authorization: `Bearer ${token}` }, withheld: null };
}

/** A browser write must come from this page. A cross-site form or `no-cors` fetch would otherwise borrow the token:
the Origin header must name this host, and `Sec-Fetch-Site`, when sent, must say same-origin.

That alone passes DNS rebinding, where another site's name resolves here and is both Origin and Host. So, as the
curator's own write guard does, a DNS name must also be listed, in ARGUS_CURATOR_CORS_ORIGINS. localhost and IP addresses cannot be rebound, and need no entry. */
export function sameOrigin(headers: Headers, env: Env): boolean {
  const site = headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin") return false;
  const origin = headers.get("origin");
  if (!origin) return false;
  let from: URL;
  try {
    from = new URL(origin);
  } catch {
    return false;
  }
  const host = headers.get("x-forwarded-host")?.split(",")[0].trim() || headers.get("host");
  if (!host || from.host !== host.toLowerCase()) return false;
  return cannotRebind(from.hostname) || listedOrigins(env).includes(from.origin);
}

function cannotRebind(hostname: string): boolean {
  return hostname === "localhost" || hostname.startsWith("[") || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname);
}

function listedOrigins(env: Env): string[] {
  return (env[ORIGINS_VAR]?.trim() || env[OLD_ORIGINS_VAR] || "").split(",").map((entry) => entry.trim().toLowerCase().replace(/\/$/, ""));
}

/** A read must be for a name this page is known by. A same-origin GET carries no Origin to check, so this holds the
Host to the rule above (localhost, an IP address, or a listed origin's host): under DNS rebinding another site's
script could otherwise read every source image here. A proxy's X-Forwarded-Host is held to it as well as the Host,
never instead of it, since a page's script can set that header. Another site's `<img>` is refused by Sec-Fetch-Site,
where the browser sends it; `none` is a person opening an image in a tab. */
export function readable(headers: Headers, env: Env): boolean {
  const site = headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin" && site !== "none") return false;
  const hosts = [headers.get("host") ?? ""];
  const forwarded = headers.get("x-forwarded-host");
  if (forwarded !== null) hosts.push(forwarded.split(",")[0].trim());
  return hosts.every((host) => {
    let at: URL;
    try {
      at = new URL(`http://${host}`);
    } catch {
      return false;
    }
    return cannotRebind(at.hostname) || listedOrigins(env).some((origin) => origin.replace(/^https?:\/\//, "") === host.toLowerCase());
  });
}

export interface Upstream {
  method: string;
  headers: Record<string, string>;
  body: Uint8Array | null;
  signal: AbortSignal;
}

/** Sends one request to the curator and returns its reply, streamed. The route passes a node:http sender. */
export type Send = (url: string, init: Upstream) => Promise<Response>;

function refuse(detail: string, status: number): Response {
  return Response.json({ detail }, { status });
}

const warned = new Set<string>();

/** The request body, or null once it passes MAX_BODY_BYTES: a chunked one names no length to check first. */
async function readBody(request: Request): Promise<Uint8Array | null> {
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    body.set(chunk, at);
    at += chunk.byteLength;
  }
  return body;
}

/** `curatorAuthHeaders` for a call this server is about to make. A token kept back is logged once per host. */
function sendableAuth(url: string, env: Env): Record<string, string> {
  const auth = curatorAuthHeaders(url, env);
  if (auth.withheld && !warned.has(auth.withheld)) {
    warned.add(auth.withheld);
    console.warn(`curator proxy: not sending ${TOKEN_VAR} to ${auth.withheld} over plain http; use https, or add the host to ${PLAIN_HTTP_KEY_HOSTS_VAR}`);
  }
  return auth.headers;
}

/** Forward one page write to the curator with the token, and hand its reply back as it streams. */
export async function proxyCuratorWrite(request: Request, env: Env, send: Send): Promise<Response> {
  const path = new URL(request.url).pathname.slice(PROXY_PREFIX.length);
  if (!isProxiedWrite(request.method, path)) return refuse(`not a curator write this page makes: ${request.method} ${path}`, 404);
  if (!sameOrigin(request.headers, env)) return refuse(`curator writes are taken only from this page; opened by a host name, its origin must be in ${ORIGINS_VAR}`, 403);
  const length = Number(request.headers.get("content-length") ?? "0");
  if (length > MAX_BODY_BYTES) return refuse("request body too large", 413);
  const body = await readBody(request);
  if (!body) return refuse("request body too large", 413);

  const base = serverCuratorUrl(env);
  const url = `${base}${path}`;
  const headers: Record<string, string> = { Accept: request.headers.get("accept") ?? "*/*", ...sendableAuth(url, env) };
  if (body.byteLength) headers["Content-Type"] = request.headers.get("content-type") ?? "application/json";

  const reply = await reach(send, url, { method: request.method, headers, body: body.byteLength ? body : null, signal: request.signal });
  const out = new Headers();
  out.set("Content-Type", reply.headers.get("content-type") ?? "application/json");
  // no-transform keeps `next start`'s compression from buffering an SSE stream.
  out.set("Cache-Control", "no-cache, no-transform");
  out.set("X-Accel-Buffering", "no");
  return new Response(reply.body, { status: reply.status, statusText: reply.statusText, headers: out });
}

/** Forward one page read to the curator, with the token if it is an image, and hand its reply back. */
export async function proxyCuratorRead(request: Request, env: Env, send: Send): Promise<Response> {
  const { pathname, search } = new URL(request.url);
  const path = pathname.slice(PROXY_PREFIX.length);
  if (request.method !== "GET" || !isProxiedRead(path)) return refuse(`not a curator read this page makes: ${request.method} ${path}`, 404);
  if (!readable(request.headers, env)) return refuse(`curator reads are given only to this page; opened by a host name, its origin must be in ${ORIGINS_VAR}`, 403);
  const url = `${serverCuratorUrl(env)}${path}${search}`;
  const headers = { Accept: request.headers.get("accept") ?? "*/*", ...(IMAGE_ROUTES.has(path) ? sendableAuth(url, env) : {}) };
  const reply = await reach(send, url, { method: "GET", headers, body: null, signal: request.signal });
  const out = new Headers();
  out.set("Content-Type", reply.headers.get("content-type") ?? "application/json");
  // Source images: no shared cache keeps one, and a frame a later scan blocks is asked for again.
  out.set("Cache-Control", /\bno-store\b/i.test(reply.headers.get("cache-control") ?? "") ? "private, no-store" : "private, no-cache");
  // The bytes are someone's files on this page's origin: never let one run as a document.
  out.set("X-Content-Type-Options", "nosniff");
  out.set("Content-Security-Policy", "default-src 'none'; sandbox");
  // Another site's <img> can't load one either, where the browser sends no Sec-Fetch-Site (plain http off localhost).
  out.set("Cross-Origin-Resource-Policy", "same-origin");
  return new Response(reply.body, { status: reply.status, statusText: reply.statusText, headers: out });
}

/** The curator's reply, or a 502 that names the setting. */
async function reach(send: Send, url: string, init: Upstream): Promise<Response> {
  try {
    return await send(url, init);
  } catch (err: unknown) {
    // The URL may be a LAN address, and node's message repeats it ("connect ECONNREFUSED 10.0.0.5:8101"): name the
    // variable and the error code, and leave the message to the server's log.
    // A read the browser gave up on (scrolling past a thumbnail) is no fault.
    if (!init.signal.aborted) console.warn("curator proxy:", err);
    const code = err instanceof Error && "code" in err && typeof err.code === "string" ? err.code : "request failed";
    return refuse(`could not reach the curator (${URL_VAR}): ${code}`, 502);
  }
}
