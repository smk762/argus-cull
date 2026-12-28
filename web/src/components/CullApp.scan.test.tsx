// @vitest-environment jsdom
// The page around this tab's own scan: a Stop that stops nothing, and a scan that fails part way.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as api from "@/lib/api";
import type { ScanList, ScanSummary } from "@/lib/types";

import { CullApp } from "./CullApp";

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof api>()),
  getHealth: vi.fn(),
  getDetectors: vi.fn(),
  getDisplay: vi.fn(),
  getGuardPolicies: vi.fn(),
  getFolders: vi.fn(),
  getScan: vi.fn(),
  getScans: vi.fn(),
  getLabels: vi.fn(),
  getCohorts: vi.fn(),
  cancelScan: vi.fn(),
  selectScan: vi.fn(),
  scanFolder: vi.fn(),
}));

const mocked = vi.mocked(api);
const recorded = JSON.parse(readFileSync(join(__dirname, "../../public/data-tape/scan.json"), "utf8")) as ScanSummary;
const results = recorded.results.slice(0, 3);
const IDLE: ScanList = { active: null, scans: [] };
const RUNNING: ScanList = { active: { scan_id: "s1", folder: "/data/images", phase: "quality", done: 0, total: 3, pending_checks: [] }, scans: [] };

let failScan: (err: Error) => void;
let onChunk: Parameters<typeof api.scanFolder>[5];

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
  mocked.getHealth.mockResolvedValue({ status: "ok", service: "argus-curator", version: "0", manifest_version: "1", source_root: "/data/images", export_root: null, allow_move: false, scan_control: true });
  mocked.getDetectors.mockResolvedValue({} as never);
  mocked.getDisplay.mockRejectedValue(new Error("none"));
  mocked.getGuardPolicies.mockResolvedValue(null);
  mocked.getFolders.mockRejectedValue(new Error("none"));
  mocked.getCohorts.mockRejectedValue(new Error("none"));
  mocked.getLabels.mockResolvedValue({ folder: "/data/images", labels: {} });
  mocked.getScans.mockResolvedValue(IDLE);
  mocked.getScan.mockRejectedValue(new Error("unknown scan_id"));
  mocked.scanFolder.mockImplementation((...args) => {
    onChunk = args[5];
    return new Promise((_, reject) => {
      failScan = reject;
    });
  });
});

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));

async function startScan() {
  render(<CullApp />);
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "New scan" }));
  await settle();
  fireEvent.click(screen.getByRole("button", { name: /^Scan / }));
  await settle();
  expect(mocked.scanFolder).toHaveBeenCalledTimes(1);
}

describe("Stop on this tab's own scan", () => {
  const stop = () => screen.getByRole<HTMLButtonElement>("button", { name: /^Stop/ });

  it("can be pressed again when the curator listed no scan yet, and when the call failed", async () => {
    await startScan();
    fireEvent.click(stop());
    await settle();
    expect(mocked.cancelScan).not.toHaveBeenCalled();
    expect([stop().textContent, stop().disabled]).toEqual(["Stop", false]);

    mocked.getScans.mockResolvedValue(RUNNING);
    mocked.cancelScan.mockRejectedValueOnce(new Error("curator busy"));
    fireEvent.click(stop());
    await settle();
    expect(screen.getByText("curator busy")).toBeTruthy();
    expect([stop().textContent, stop().disabled]).toEqual(["Stop", false]);
  });

  it("stays at Stopping… once the curator took it, until the scan ends", async () => {
    await startScan();
    mocked.getScans.mockResolvedValue(RUNNING);
    mocked.cancelScan.mockResolvedValue(undefined);
    fireEvent.click(stop());
    await settle();
    expect(mocked.cancelScan).toHaveBeenCalledWith("s1");
    expect([stop().textContent, stop().disabled]).toEqual(["Stopping…", true]);
  });
});

describe("a scan that fails after its first batch", () => {
  const batch = { scan_id: "s1", folder: "/data/images", phase: "quality", done: 3, total: 4, pending_checks: [], results } as never;

  it.each([
    ["the filter request that follows succeeds", () => mocked.selectScan.mockResolvedValue({ scan_id: "s1", rows: [], kept: 0, total: 0 } as never)],
    ["the filter request that follows fails", () => mocked.selectScan.mockRejectedValue(new Error("unknown scan_id"))],
  ])("still says why when %s", async (_, answer) => {
    answer();
    mocked.getScans.mockResolvedValue({ active: null, scans: [{ scan_id: "s1", folder: "/data/images", total: 4, updated_at: "" }] });
    await startScan();
    await act(async () => onChunk?.(batch));
    await act(async () => failScan(new Error("disk full")));
    await settle();
    expect(mocked.selectScan).toHaveBeenCalled();
    expect(screen.getByText("disk full")).toBeTruthy();
    expect(screen.queryByText("unknown scan_id")).toBeNull();
  });
});
