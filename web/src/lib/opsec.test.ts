// The opsec gate for imported docs (scripts/opsec.mjs). It fails closed and never echoes a denylisted term.
import { describe, expect, it } from "vitest";

import { opsecHits } from "../../scripts/opsec.mjs";

const kinds = (text: string) => opsecHits(text).map((hit) => hit.kind);

describe("opsec gate", () => {
  it("treats the CGNAT range Tailscale uses as private", () => {
    expect(kinds("ssh 100.101.102.103")).toEqual(["private IPv4 address"]);
    expect(kinds("ssh 100.64.0.1 and 100.127.255.254")).toHaveLength(2);
    expect(kinds("public 100.63.0.1 and 100.128.0.1")).toEqual([]);
  });

  it("treats all of fe80::/10 as link-local", () => {
    expect(kinds("ping fe90::1:2")).toEqual(["link-local or unique-local IPv6 address"]);
    expect(kinds("ping febf::a:b")).toHaveLength(1);
    expect(kinds("ping fe80::a:b")).toHaveLength(1);
    expect(kinds("ping fec0::a:b")).toEqual([]);
  });

  it("withholds a pattern hit that overlaps a denylisted term", () => {
    const text = "Mail Alice.Smith@example.org\nor see /home/alicesmith/notes";
    const hits = opsecHits(text, ["alice.smith@example.org", "alicesmith"]);
    expect(hits.map((hit) => hit.kind).sort()).toEqual(["denylisted term", "denylisted term", "email address", "home directory path"]);
    expect(JSON.stringify(hits).toLowerCase()).not.toContain("alice");
    // A pattern hit away from any term still says what it found.
    expect(opsecHits("bob@example.org", ["alice"])).toEqual([{ kind: "email address", match: "bob@example.org", line: 1 }]);
  });

  it("reports a denylisted term on its own line when lowercasing changes the text's length", () => {
    // "İ" lowercases to two code units, so offsets into a lowercased copy run ahead of the original.
    const hits = opsecHits("İİİİİİ\nAb\ncd", ["ab"]);
    expect(hits).toEqual([{ kind: "denylisted term", match: "(withheld)", line: 2 }]);
  });
});
