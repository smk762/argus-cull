// The browser asks only this page's server for the curator's data: a call to the curator's own port would go round
// CULL_PASSWORD, and need that port open.
import { afterEach, expect, it, vi } from "vitest";

import * as api from "./api";

afterEach(() => vi.unstubAllGlobals());

it("reads scans, thumbnails and images from the page's own server", async () => {
  vi.stubGlobal("window", { location: { hostname: "192.0.2.7" } });
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    asked.push(url);
    return Response.json({});
  });
  await Promise.all([api.getHealth(), api.getDetectors(), api.getGuardPolicies(), api.getFolders("a b"), api.getScan("s1"), api.getScans()]);
  asked.push(api.thumbUrl("s1", "set/a.jpg"), api.imageUrl("s1", "set/a.jpg"));
  expect(asked.sort()).toEqual([
    "/api/curator/detectors",
    "/api/curator/folders?path=a+b",
    "/api/curator/guard/policies",
    "/api/curator/health",
    "/api/curator/image?path=set%2Fa.jpg&scan_id=s1",
    "/api/curator/scan/s1",
    "/api/curator/scans",
    "/api/curator/thumb?path=set%2Fa.jpg&scan_id=s1",
  ]);
});
