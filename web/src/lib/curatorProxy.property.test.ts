// Properties of the curator write proxy's three guards (lib/curatorProxy.ts): which URLs get the service token,
// which requests count as this page's own, and which routes are forwarded at all (argus-cull#192, ADR-0011).
// Each expected answer comes from how the case was built, never from the code under test.
import { describe, expect, it } from "vitest";

import { curatorAuthHeaders, isProxiedWrite, ORIGINS_VAR, PLAIN_HTTP_KEY_HOSTS_VAR, plaintextCredentialHost, sameOrigin, TOKEN_VAR } from "./curatorProxy";
import { fc } from "./pbt";

const TOKEN = "s3cret-token";
const octet = fc.integer({ min: 0, max: 255 });
const port = fc.integer({ min: 1024, max: 65535 }).map(String);
// A label with hyphens third and fourth (`xn--`) is punycode to `URL`, which refuses one that does not decode.
const label = fc.stringMatching(/^[a-z][a-z0-9-]{0,8}[a-z0-9]$/).filter((name) => !/^..--/.test(name));

/**
 * Hosts that are this machine, including an IPv4-mapped loopback. `URL` rewrites `[::ffff:127.0.0.1]` to
 * `[::ffff:7f00:1]`; that hex form is still 127.0.0.0/8 and still receives the token.
 */
const loopbackHost = fc.oneof(
  fc.constantFrom("localhost", "LOCALHOST", "localhost.", "[::1]", "[0:0:0:0:0:0:0:1]"),
  fc.tuple(octet, octet, octet).map(([b, c, d]) => `127.${b}.${c}.${d}`),
  fc.tuple(octet, octet, octet).map(([b, c, d]) => `[::ffff:127.${b}.${c}.${d}]`),
);

/** Hosts that are not, some of them dressed up to look like it. */
const remoteHost = fc.oneof(
  fc.tuple(label, label).map(([name, zone]) => `${name}.${zone}.example`),
  label.map((name) => `localhost.${name}.example`),
  label.map((name) => `127.0.0.1.${name}.example`),
  label.map((name) => `${name}.localhost.example`),
  label.map((name) => `${name}.localhost`),
  label.map((name) => `${name}localhost`),
  // Addresses a loose loopback test could take for this machine: any-address, private and link-local ranges.
  fc.constantFrom("0.0.0.0", "10.0.0.5", "172.16.0.1", "192.168.1.10", "169.254.169.254", "126.255.255.255", "128.0.0.1"),
  fc.tuple(fc.integer({ min: 1, max: 126 }), octet, octet, octet).map(([a, b, c, d]) => `${a}.${b}.${c}.${d}`),
  fc.tuple(fc.integer({ min: 128, max: 223 }), octet, octet, octet).map(([a, b, c, d]) => `${a}.${b}.${c}.${d}`),
  // IPv6 in the spelling `URL` gives back, which is the one an allow-list entry has to use.
  fc.constantFrom("[::2]", "[fd00::1]", "[::ffff:a00:1]", "[2001:db8::127]"),
);

/** An allow-list entry in the forms cortex takes, with stray case and spaces. */
const dress = (entry: string) => fc.constantFrom(entry, ` ${entry} `, entry.toUpperCase(), `${entry}.`).filter((dressed) => !dressed.includes("]."));

const path = fc.constantFrom("", "/", "/scan/abc/select", "/scans/purge?x=1");

/** Entries that look like *host* and are not it: a part of it, more than it, its parent zone, and wildcards. */
const nearMisses = (host: string) => [host.slice(1), host.slice(0, -1), `x${host}`, `${host}x`, host.split(".").slice(1).join("."), `*.${host}`, "*", "http://*"];

describe("curatorAuthHeaders: where the service token may go", () => {
  it("sends it over plain http to a loopback host, listed or not", () => {
    fc.assert(
      fc.property(loopbackHost, fc.option(port), path, fc.array(remoteHost, { maxLength: 3 }), (host, at, rest, others) => {
        const url = `http://${host}${at ? `:${at}` : ""}${rest}`;
        const sent = curatorAuthHeaders(url, { [TOKEN_VAR]: TOKEN, [PLAIN_HTTP_KEY_HOSTS_VAR]: others.join(",") });
        expect(sent).toEqual({ headers: { Authorization: `Bearer ${TOKEN}` }, withheld: null });
      }),
    );
  });

  it("keeps it back over plain http from a host that is neither loopback nor listed", () => {
    fc.assert(
      fc.property(
        remoteHost,
        fc.option(port),
        path,
        fc.array(remoteHost, { maxLength: 3 }),
        fc.constantFrom("", "localhost@", "127.0.0.1@", "localhost:80@", "user:pw@"),
        port,
        (host, at, rest, others, userinfo, wrongPort) => {
          const url = `http://${userinfo}${host}${at ? `:${at}` : ""}${rest}`;
          // Other hosts, the same host on another port, and the same host over https: none of them list this URL.
          const unrelated = others.filter((other) => other !== host);
          const allow = [...unrelated, ...nearMisses(host), ...(wrongPort === (at ?? "80") ? [] : [`${host}:${wrongPort}`, `http://${host}:${wrongPort}`]), `https://${host}${at ? `:${at}` : ""}`].join(", ");
          const sent = curatorAuthHeaders(url, { [TOKEN_VAR]: TOKEN, [PLAIN_HTTP_KEY_HOSTS_VAR]: allow });
          expect(sent.headers).toEqual({});
          expect(sent.withheld).toBe(`${host.toLowerCase()}:${at ?? "80"}`);
          expect(plaintextCredentialHost(url, allow)).toBe(sent.withheld);
        },
      ),
      // Pinned, so no seed leaves them out: the addresses and names nearest to this machine's own.
      { examples: ["0.0.0.0", "10.0.0.5", "172.16.0.1", "192.168.1.10", "169.254.169.254", "128.0.0.1", "a.localhost", "notlocalhost", "localhost.a.example", "[::2]"].map((host): [string, string | null, string, string[], string, string] => [host, null, "/scans/purge", [], "", "8101"]) },
    );
  });

  it("sends it over plain http to a listed host, in each form an entry takes", () => {
    fc.assert(
      fc.property(
        remoteHost.chain((host) => fc.tuple(fc.constant(host), fc.option(port))).chain(([host, at]) => {
          const entries = [host, `${host}:${at ?? "80"}`, `http://${host}:${at ?? "80"}`, ...(at ? [] : [`http://${host}`])];
          return fc.tuple(fc.constant(host), fc.constant(at), fc.constantFrom(...entries).chain(dress));
        }),
        path,
        fc.array(remoteHost, { maxLength: 2 }),
        ([host, at, entry], rest, others) => {
          const url = `http://${host}${at ? `:${at}` : ""}${rest}`;
          const sent = curatorAuthHeaders(url, { [TOKEN_VAR]: TOKEN, [PLAIN_HTTP_KEY_HOSTS_VAR]: [...others, entry].join(",") });
          expect(sent).toEqual({ headers: { Authorization: `Bearer ${TOKEN}` }, withheld: null });
        },
      ),
    );
  });

  it("sends it over https to any host, and never sends one that is not set", () => {
    fc.assert(
      fc.property(fc.oneof(remoteHost, loopbackHost), fc.option(port), fc.constantFrom("http", "https"), fc.constantFrom(undefined, "", "   "), (host, at, scheme, blank) => {
        const url = `${scheme}://${host}${at ? `:${at}` : ""}/scans/purge`;
        expect(curatorAuthHeaders(url, { [TOKEN_VAR]: blank })).toEqual({ headers: {}, withheld: null });
        if (scheme === "https") expect(curatorAuthHeaders(url, { [TOKEN_VAR]: TOKEN }).headers).toEqual({ Authorization: `Bearer ${TOKEN}` });
      }),
    );
  });

  it("keeps it back from a URL it cannot read", () => {
    fc.assert(
      fc.property(fc.string(), fc.string(), (junk, allow) => {
        fc.pre(!URL.canParse(junk));
        expect(curatorAuthHeaders(junk, { [TOKEN_VAR]: TOKEN, [PLAIN_HTTP_KEY_HOSTS_VAR]: allow }).headers).toEqual({});
      }),
    );
  });
});

const site = fc.constantFrom("same-site", "cross-site", "none", "", "Same-Origin", "same-origin, same-origin", "same-origin;x");
const hostName = fc.oneof(fc.constantFrom("localhost", "127.0.0.1", "10.0.0.5", "[::1]"), label.map((name) => `${name}.example`));
const scheme = fc.constantFrom("http", "https");
/** An ARGUS_CURATOR_CORS_ORIGINS that lists everything asked of it, so no refusal below can be for a missing entry. */
const listing = (...origins: string[]) => ({ [ORIGINS_VAR]: origins.join(",") });

describe("sameOrigin: a write must come from this page", () => {
  it("refuses a request whose Origin names another host or port", () => {
    fc.assert(
      fc.property(scheme, hostName, hostName, port, port, fc.option(fc.constantFrom("same-origin")), fc.boolean(), (via, from, to, fromPort, toPort, fetchSite, forwarded) => {
        fc.pre(from !== to || fromPort !== toPort);
        const origin = `${via}://${from}:${fromPort}`;
        const headers = new Headers({ origin, [forwarded ? "x-forwarded-host" : "host"]: `${to}:${toPort}` });
        // Behind a proxy the forwarded host is the page's; a Host header that matches must not win over it.
        if (forwarded) headers.set("host", `${from}:${fromPort}`);
        if (fetchSite) headers.set("sec-fetch-site", fetchSite);
        expect(sameOrigin(headers, listing(origin, `${via}://${to}:${toPort}`))).toBe(false);
      }),
    );
  });

  it("refuses a request whose Sec-Fetch-Site is anything but same-origin, even from this host", () => {
    fc.assert(
      fc.property(scheme, hostName, port, site, (via, host, at, fetchSite) => {
        const origin = `${via}://${host}:${at}`;
        const headers = new Headers({ origin, host: `${host}:${at}`, "sec-fetch-site": fetchSite });
        expect(sameOrigin(headers, listing(origin))).toBe(false);
      }),
    );
  });

  it("refuses a request with no Origin, or one that is not a URL", () => {
    fc.assert(
      fc.property(hostName, port, fc.option(fc.constantFrom("null", "localhost", "//localhost", "")), (host, at, origin) => {
        const headers = new Headers({ host: `${host}:${at}`, "sec-fetch-site": "same-origin" });
        if (origin != null) headers.set("origin", origin);
        expect(sameOrigin(headers, listing(`http://${host}:${at}`))).toBe(false);
      }),
    );
  });

  it("takes this page's own request: the same host and port, and a DNS name only when listed", () => {
    fc.assert(
      fc.property(scheme, hostName, port, fc.boolean(), fc.boolean(), (via, host, at, withSite, listed) => {
        const origin = `${via}://${host}:${at}`;
        const headers = new Headers({ origin, host: `${host}:${at}` });
        if (withSite) headers.set("sec-fetch-site", "same-origin");
        const rebindable = host.endsWith(".example");
        // Entries that are not this origin: another site, this host under the other scheme or on another port, and a
        // name this one only ends.
        const others = ["https://other.example", `${via === "http" ? "https" : "http"}://${host}:${at}`, `${via}://${host}:${at === "1024" ? "1025" : "1024"}`, `${via}://x${host}:${at}`];
        expect(sameOrigin(headers, listed ? listing(...others, origin) : listing(...others))).toBe(!rebindable || listed);
      }),
    );
  });
});

const segment = fc.oneof(
  fc.constantFrom("scan", "scans", "folder", "stream", "purge", "export", "cancel", "delete", "select", "abc-123", "", " ", "scan\n", "%2F", "SCAN"),
  // Dot segments as a URL parser reads them, and near misses that are ordinary ids.
  fc.constantFrom(".", "..", "%2e", "%2E%2e", ".%2e", "%2e.", ".\t.", "..\n", " ..", ".. ", "..\\x", "a\\b", "...", "..a", "%2e%2e%2e", ".%2f"),
  fc.string({ maxLength: 6 }),
);
const anyPath = fc.oneof(
  fc.array(segment, { maxLength: 5 }).map((parts) => `/${parts.join("/")}`),
  fc.array(segment, { maxLength: 5 }).map((parts) => parts.join("/")),
  fc.string(),
);
const method = fc.constantFrom("POST", "DELETE", "GET", "PUT", "PATCH", "HEAD", "OPTIONS", "post", "delete", "POST ", "");

/** A segment `new URL()` would resolve away, or split: `.` or `..` (plain or as %2e, once the characters it drops
are gone), or anything with a backslash, which it reads as a slash. Such a segment is no scan id. */
function resolvedAway(part: string): boolean {
  const read = [...part]
    .filter((ch) => ch > " ")
    .join("")
    .split(/%2e/i)
    .join(".");
  return part.includes("\\") || read === "." || read === "..";
}

/** The routes the page writes to, restated by path segment: ADR-0011's list. */
function listedRoute(verb: string, route: string): boolean {
  const parts = route.split("/");
  if (parts[0] !== "" || parts.length < 3) return false;
  const [, first, second, third] = parts;
  const scanId = second !== "" && !resolvedAway(second);
  if (verb === "DELETE") return parts.length === 3 && first === "scan" && scanId;
  if (verb !== "POST") return false;
  if (parts.length === 3) return (first === "scans" && second === "purge") || (first === "export" && second === "stream");
  if (parts.length !== 4 || first !== "scan" || !scanId) return false;
  return ["cancel", "delete", "select"].includes(third) || (second === "folder" && third === "stream");
}

/** A scan id as the curator makes them, and never a dot segment. */
const scanIdText = fc.stringMatching(/^[A-Za-z0-9_.-]{1,12}$/).filter((id) => id !== "." && id !== "..");

describe("isProxiedWrite: not an open relay to the curator", () => {
  it("takes no action on a scan but cancel, delete and select", () => {
    const id = scanIdText;
    const action = fc.oneof(fc.constantFrom("export", "purge", "stream", "folder", "scan", "Cancel", "DELETE", "selects", "xselect", "cancel.json", "select%2F", ""), fc.string({ maxLength: 8 }));
    fc.assert(
      fc.property(id, action, (scan, word) => {
        // POST /scan/folder/stream is a listed route of its own.
        fc.pre(!["cancel", "delete", "select"].includes(word) && !(scan === "folder" && word === "stream"));
        expect(isProxiedWrite("POST", `/scan/${scan}/${word}`)).toBe(false);
        expect(isProxiedWrite("DELETE", `/scan/${scan}/${word}`)).toBe(false);
      }),
    );
  });

  it("accepts only the listed route shapes", () => {
    fc.assert(
      fc.property(method, anyPath, (verb, route) => {
        expect(isProxiedWrite(verb, route)).toBe(listedRoute(verb, route));
      }),
    );
  });

  it("takes no scan route whose id the sender's URL parser would resolve away", () => {
    // The sender builds its request with new URL(): there `/scan/../cancel` is `/cancel` and `DELETE /scan/..` is
    // `DELETE /`, neither of them a route on ADR-0011's list.
    const dots = fc.constantFrom(".", "..", "%2e", "%2E", "%2e%2e", ".%2E", "%2e.");
    // Tabs and newlines the parser drops wherever they are. (A space it trims only at the very end of a URL, where
    // `DELETE /scan/.. ` is `DELETE /` again; isProxiedWrite refuses a spaced dot segment anywhere.)
    const dropped = fc.constantFrom("", "\t", "\n", "\r");
    const dotSegment = fc.tuple(dropped, dots, dropped).map(([before, dot, after]) => `${before}${dot}${after}`);
    fc.assert(
      fc.property(fc.oneof(dotSegment, fc.constantFrom(".\t.", "..\\", "..\\cancel", "a\\..\\..\\health")), fc.constantFrom("cancel", "delete", "select"), (id, action) => {
        expect(isProxiedWrite("DELETE", `/scan/${id}`)).toBe(false);
        expect(isProxiedWrite("POST", `/scan/${id}/${action}`)).toBe(false);
        // What the route is spared: the parser turns the id into another path altogether.
        expect(new URL(`http://curator.test/scan/${id}/${action}`).pathname).not.toMatch(/^\/scan\/[^/]+\/(?:cancel|delete|select)$/);
      }),
    );
  });

  it("takes no scan route whose id is a dot segment once a trailing space is trimmed", () => {
    for (const id of [".. ", ". ", " ..", "%2e%2e "]) {
      expect(isProxiedWrite("DELETE", `/scan/${id}`), JSON.stringify(id)).toBe(false);
      expect(isProxiedWrite("POST", `/scan/${id}/cancel`), JSON.stringify(id)).toBe(false);
    }
    expect(new URL("http://curator.test/scan/.. ").pathname).toBe("/");
  });

  it("accepts each listed route, and none of them with anything added", () => {
    const id = scanIdText;
    const routes = id.chain((scan) =>
      fc.constantFrom<[string, string]>(
        ["POST", "/scan/folder/stream"],
        ["POST", `/scan/${scan}/cancel`],
        ["POST", `/scan/${scan}/delete`],
        ["POST", `/scan/${scan}/select`],
        ["POST", "/scans/purge"],
        ["POST", "/export/stream"],
        ["DELETE", `/scan/${scan}`],
      ),
    );
    fc.assert(
      fc.property(routes, fc.constantFrom("/", "/x", "//", "?x=1", "#x", " ", "\n", "/..", "/stream"), fc.constantFrom("/x", "/api/curator", " ", "x", "//host", "http://host"), ([verb, route], suffix, prefix) => {
        expect(isProxiedWrite(verb, route)).toBe(true);
        expect(isProxiedWrite(verb === "POST" ? "DELETE" : "POST", route)).toBe(false);
        expect(isProxiedWrite("GET", route)).toBe(false);
        expect(isProxiedWrite(verb.toLowerCase(), route)).toBe(false);
        expect(isProxiedWrite(verb, `${prefix}${route}`)).toBe(false);
        // A scan id is any run of characters but a slash, so only DELETE /scan/<id> takes a suffix without one, as a longer id.
        expect(isProxiedWrite(verb, `${route}${suffix}`)).toBe(verb === "DELETE" && !suffix.startsWith("/"));
      }),
    );
  });
});
