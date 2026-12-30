import { afterEach, expect, it, vi } from "vitest";

import { scanFolder } from "./api";

// The reader is argus-cortex's, tested there. These hold what a scan does with the stream it reads.

afterEach(() => vi.unstubAllGlobals());

function scan(body: BodyInit | null, onProgress: (progress: unknown) => void = () => {}) {
  vi.stubGlobal("fetch", async () => new Response(body));
  const checks = { withGarments: false, setAge: false, readBodies: false };
  return scanFolder("/photos", {} as Parameters<typeof scanFolder>[1], null, checks, onProgress, () => {});
}

it("resolves with the last event when no blank line follows it", async () => {
  const seen: unknown[] = [];
  const result = await scan('event: progress\ndata: {"done":1}\n\nevent: complete\ndata: {"scan_id":"s1"}', (p) => seen.push(p));
  expect(seen).toEqual([{ done: 1 }]);
  expect(result).toEqual({ scan_id: "s1" });
});

it("reports an error event that is not JSON", async () => {
  await expect(scan("event: error\ndata: upstream timed out\n\n")).rejects.toThrow("upstream timed out");
});

it("says so when the stream ends with no result, or has no body", async () => {
  await expect(scan('event: complete\ndata: {"scan_i')).rejects.toThrow("The curator ended the stream without a result.");
  await expect(scan(null)).rejects.toThrow("The curator response had no body.");
});

it("closes the stream when a handler throws", async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start: (controller) => controller.enqueue(new TextEncoder().encode('event: progress\ndata: {"done":1}\n\n')),
    cancel: () => {
      cancelled = true;
    },
  });
  const run = scan(body, () => {
    throw new Error("stop");
  });
  await expect(run).rejects.toThrow("stop");
  expect(cancelled).toBe(true);
});
