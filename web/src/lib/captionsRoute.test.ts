// The captions route's input checks. They run before the source folder is touched.
import { describe, expect, it } from "vitest";

import { POST } from "../app/api/captions/route.live";

const post = (body: string) => POST(new Request("http://cull.test/api/captions", { method: "POST", body, headers: { "Content-Type": "application/json" } }));

describe("POST /api/captions", () => {
  it("answers 400, not a crash, for JSON that is not an object with paths", async () => {
    for (const body of ["null", "1", '"x"', "[]", "{}", '{"paths":[1]}']) {
      const response = await post(body);
      expect(response.status, body).toBe(400);
      expect(await response.json(), body).toEqual({ detail: "paths must be a list of strings" });
    }
    expect((await post("{")).status).toBe(400);
  });
});
