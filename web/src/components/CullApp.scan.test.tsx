// @vitest-environment jsdom
// The page around this tab's own scan: a Stop that stops nothing.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as api from "@/lib/api";
import type { ScanList } from "@/lib/types";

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
const IDLE: ScanList = { active: null, scans: [] };
const RUNNING: ScanList = { active: { scan_id: "s1", folder: "/data/images", phase: "quality", done: 0, total: 3, pending_checks: [] }, scans: [] };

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
  mocked.scanFolder.mockImplementation(() => new Promise(() => {}));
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
