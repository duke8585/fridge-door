import { useCallback, useEffect, useRef, useState } from "react";

export const DOUBLE_TAP_GUARD_MS = 300;

export type ArmControlProps = {
  "data-armed"?: "true";
  onBlur: () => void;
  onKeyDown: (e: { repeat: boolean; key: string; preventDefault: () => void }) => void;
};

/** Ignore repeated Enter/Space activation while a key is held down. */
export function guardRepeatActivation(e: { repeat: boolean; key: string; preventDefault: () => void }): boolean {
  if (e.repeat && (e.key === "Enter" || e.key === " ")) {
    e.preventDefault();
    return true;
  }
  return false;
}

/**
 * Pure two-tap confirmation controller (used by `useArmed` and directly testable in node):
 * - First `tap(key)` arms `key` for `ms` (default 5000 ms) and returns false.
 * - Second `tap(key)` within `DOUBLE_TAP_GUARD_MS` (300 ms) is ignored (returns false).
 * - Second `tap(key)` after 300 ms disarms and returns true.
 * - Tapping another key switches the armed key and resets the 300 ms guard & timeout.
 */
export function createArmController<K>(
  onChange: (armed: K | null) => void,
  ms = 5000,
  now: () => number = () => Date.now(),
): {
  current: () => K | null;
  tap: (key: K) => boolean;
  disarm: () => void;
  dispose: () => void;
} {
  let armed: K | null = null;
  let armedAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const set = (next: K | null): void => {
    clearTimeout(timer);
    timer = undefined;
    if (armed === next) return;
    armed = next;
    if (next !== null) {
      timer = setTimeout(() => {
        timer = undefined;
        armed = null;
        onChange(null);
      }, ms);
    }
    onChange(next);
  };

  const tap = (key: K): boolean => {
    if (armed === key) {
      if (now() - armedAt < DOUBLE_TAP_GUARD_MS) return false;
      set(null);
      return true;
    }
    armedAt = now();
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = undefined;
      armed = null;
      onChange(null);
    }, ms);
    const changed = armed !== key;
    armed = key;
    if (changed) onChange(key);
    return false;
  };

  const disarm = (): void => set(null);

  return {
    current: () => armed,
    tap,
    disarm,
    dispose: () => {
      clearTimeout(timer);
      timer = undefined;
    },
  };
}

/**
 * Two-tap confirmation: `tap(key)` arms `key` on the first tap and returns true on the second.
 * An armed key disarms after `ms` (default 5000 ms), on Escape, on outside pointerdown, on blur,
 * or when another key is tapped. Ignores accidental rapid double-clicks (< 300 ms) and key-repeat.
 */
export function useArmed<K>(ms = 5000): {
  armed: K | null;
  tap: (key: K) => boolean;
  disarm: () => void;
  armProps: (key: K) => ArmControlProps;
} {
  const [armed, setArmed] = useState<K | null>(null);
  const ctrlRef = useRef<ReturnType<typeof createArmController<K>> | null>(null);
  if (!ctrlRef.current) {
    ctrlRef.current = createArmController<K>(setArmed, ms);
  }

  useEffect(() => {
    const ctrl = createArmController<K>(setArmed, ms);
    ctrlRef.current = ctrl;
    return () => ctrl.dispose();
  }, [ms]);

  const disarm = useCallback(() => ctrlRef.current?.disarm(), []);

  useEffect(() => {
    if (armed === null) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === "Escape") ctrlRef.current?.disarm();
    };
    const onPointerDown = (e: PointerEvent): void => {
      if (e.target instanceof Element && e.target.closest('[data-armed="true"], .armed')) return;
      ctrlRef.current?.disarm();
    };
    const onBlur = (): void => ctrlRef.current?.disarm();
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("blur", onBlur);
    };
  }, [armed]);

  const tap = (key: K): boolean => ctrlRef.current?.tap(key) ?? false;

  const armProps = (key: K): ArmControlProps => ({
    "data-armed": armed === key ? "true" : undefined,
    onBlur: () => {
      if (armed === key) ctrlRef.current?.disarm();
    },
    onKeyDown: (e) => {
      guardRepeatActivation(e);
    },
  });

  return { armed, tap, disarm, armProps };
}
