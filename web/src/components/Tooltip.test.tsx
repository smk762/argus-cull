// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Tooltip } from "./Tooltip";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function renderTooltip() {
  render(
    <Tooltip text="Why this frame is held">
      <button type="button">Held</button>
    </Tooltip>,
  );
  return screen.getByRole("button", { name: "Held" });
}

// WCAG 1.4.13, which CLAUDE.md's house exception for this component relies on.
describe("Tooltip", () => {
  it("shows on focus and describes its target, and hides on blur", () => {
    const target = renderTooltip();
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.focus(target);
    const tip = screen.getByRole("tooltip");
    expect(tip.textContent).toBe("Why this frame is held");
    expect(target.parentElement?.getAttribute("aria-describedby")).toBe(tip.id);
    fireEvent.blur(target);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("closes on Escape, and the Escape does not reach the dialog it sits in", () => {
    const target = renderTooltip();
    const dialogKeys = vi.fn();
    document.addEventListener("keydown", dialogKeys);
    fireEvent.focus(target);
    expect(screen.getByRole("tooltip")).toBeTruthy();
    fireEvent.keyDown(target, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(dialogKeys).not.toHaveBeenCalled();
    document.removeEventListener("keydown", dialogKeys);
  });

  it("stays open while the pointer moves onto it, and closes once the pointer leaves both", () => {
    vi.useFakeTimers();
    const target = renderTooltip();
    fireEvent.mouseEnter(target.parentElement as HTMLElement);
    const tip = screen.getByRole("tooltip");
    fireEvent.mouseLeave(target.parentElement as HTMLElement);
    fireEvent.mouseEnter(tip);
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.getByRole("tooltip")).toBe(tip);
    fireEvent.mouseLeave(tip);
    act(() => vi.advanceTimersByTime(1000));
    expect(screen.queryByRole("tooltip")).toBeNull();
  });
});
