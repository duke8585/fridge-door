import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createArmController, DOUBLE_TAP_GUARD_MS, guardRepeatActivation } from "../src/lib/armed";

describe("armed two-tap controller", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T12:00:00.000Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("arms on first tap, ignores rapid double-taps (< 300ms), and commits after 300ms", () => {
    const seen: (string | null)[] = [];
    const ctrl = createArmController<string>((v) => seen.push(v));

    expect(ctrl.tap("tag:a")).toBe(false);
    expect(ctrl.current()).toBe("tag:a");

    // Rapid accidental double-click within 300ms must not commit
    vi.advanceTimersByTime(DOUBLE_TAP_GUARD_MS - 1);
    expect(ctrl.tap("tag:a")).toBe(false);
    expect(ctrl.current()).toBe("tag:a");

    // Deliberate second tap after 300ms commits and disarms
    vi.advanceTimersByTime(1);
    expect(ctrl.tap("tag:a")).toBe(true);
    expect(ctrl.current()).toBeNull();
    expect(seen).toEqual(["tag:a", null]);
    ctrl.dispose();
  });

  it("disarms automatically after 5000ms and when switching targets or disarming", () => {
    const ctrl = createArmController<string>(() => {});
    expect(ctrl.tap("a")).toBe(false);

    vi.advanceTimersByTime(4999);
    expect(ctrl.current()).toBe("a");
    vi.advanceTimersByTime(1);
    expect(ctrl.current()).toBeNull();

    // Switching targets resets the 300ms guard and switches immediately
    expect(ctrl.tap("a")).toBe(false);
    vi.advanceTimersByTime(400);
    expect(ctrl.tap("b")).toBe(false);
    expect(ctrl.current()).toBe("b");
    expect(ctrl.tap("b")).toBe(false); // within 300ms of arming "b"

    ctrl.disarm();
    expect(ctrl.current()).toBeNull();
    ctrl.dispose();
  });

  it("blocks repeated Enter/Space keydown while key is held", () => {
    const preventEnter = vi.fn();
    expect(guardRepeatActivation({ repeat: true, key: "Enter", preventDefault: preventEnter })).toBe(true);
    expect(preventEnter).toHaveBeenCalledTimes(1);

    const preventSpace = vi.fn();
    expect(guardRepeatActivation({ repeat: true, key: " ", preventDefault: preventSpace })).toBe(true);
    expect(preventSpace).toHaveBeenCalledTimes(1);

    const allowFirst = vi.fn();
    expect(guardRepeatActivation({ repeat: false, key: "Enter", preventDefault: allowFirst })).toBe(false);
    expect(allowFirst).not.toHaveBeenCalled();

    const allowOther = vi.fn();
    expect(guardRepeatActivation({ repeat: true, key: "ArrowDown", preventDefault: allowOther })).toBe(false);
    expect(allowOther).not.toHaveBeenCalled();
  });
});
