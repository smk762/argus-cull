// @vitest-environment jsdom
// Delete selected asks once more before it removes source files: the second click must mean the files the first one asked about.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import * as api from "@/lib/api";
import type { ScanSummary } from "@/lib/types";

import { CullApp } from "./CullApp";

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof api>()),
  getHealth: vi.fn(),
  getDetectors: vi.fn(),
  getDisplay: vi.fn(),
  getGuardPolicies: vi.fn(),
  getScan: vi.fn(),
  getScans: vi.fn(),
  getLabels: vi.fn(),
  getCohorts: vi.fn(),
  selectScan: vi.fn(),
  deleteImages: vi.fn(),
}));

const mocked = vi.mocked(api);
const recorded = JSON.parse(readFileSync(join(__dirname, "../../public/data-tape/scan.json"), "utf8")) as ScanSummary;
const withFace = recorded.results.filter((image) => image.face_count > 0).slice(0, 2);
const noFace = recorded.results.filter((image) => image.face_count === 0).slice(0, 1);
const scan: ScanSummary = { ...recorded, results: [...withFace, ...noFace], total: 3 };

beforeEach(() => {
  window.history.replaceState(null, "", `/?scan=${scan.scan_id}`);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  mocked.getHealth.mockResolvedValue({ status: "ok", service: "argus-curator", version: "0", manifest_version: "1", source_root: "/data/images", export_root: null, allow_move: false, delete_any: true });
  mocked.getDetectors.mockResolvedValue({} as never);
  mocked.getDisplay.mockRejectedValue(new Error("none"));
  mocked.getGuardPolicies.mockResolvedValue(null);
  mocked.getCohorts.mockRejectedValue(new Error("none"));
  mocked.getLabels.mockResolvedValue({ folder: scan.folder, labels: {} });
  mocked.getScans.mockResolvedValue({ active: null, scans: [{ scan_id: scan.scan_id, folder: scan.folder, total: 3, updated_at: "" }] });
  mocked.getScan.mockResolvedValue(scan);
  mocked.selectScan.mockRejectedValue(new Error("none"));
  mocked.deleteImages.mockResolvedValue(undefined);
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
const button = () => screen.getByRole("button", { name: /^(Delete selected|Confirm delete)/ });
const faces = (value: string) => fireEvent.change(screen.getByRole("combobox", { name: "Faces" }), { target: { value } });

it("asks again when a filter changes the files a confirmed delete would take", async () => {
  expect([withFace.length, noFace.length]).toEqual([2, 1]);
  render(<CullApp />);
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "All in view (3)" }));

  faces("none");
  expect(button().textContent).toBe("Delete selected (1)");
  fireEvent.click(button());
  expect(button().textContent).toBe("Confirm delete (1)");

  faces("all");
  expect(button().textContent).toBe("Delete selected (3)");
  fireEvent.click(button());
  await settle();
  expect(mocked.deleteImages).not.toHaveBeenCalled();
  expect(button().textContent).toBe("Confirm delete (3)");

  fireEvent.click(button());
  await settle();
  expect(mocked.deleteImages).toHaveBeenCalledTimes(1);
  expect([...mocked.deleteImages.mock.calls[0][1]].sort()).toEqual(scan.results.map((image) => image.rel_path).sort());
});
