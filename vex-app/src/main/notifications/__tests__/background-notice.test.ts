/**
 * The shared notice helper with Electron's `Notification` and
 * `BrowserWindow` mocked: nothing while a window is focused, and what the OS
 * did with a notice feeds the status Settings shows.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const electron = vi.hoisted(() => {
  const instances: { opts: { title: string; body: string }; handlers: Map<string, () => void>; shown: number }[] = [];
  return {
    instances,
    focused: null as object | null,
    supported: true,
  };
});

vi.mock("electron", () => {
  class Notification {
    static isSupported(): boolean {
      return electron.supported;
    }
    readonly handlers = new Map<string, () => void>();
    shown = 0;
    constructor(readonly opts: { title: string; body: string }) {
      electron.instances.push(this);
    }
    on(event: string, handler: () => void): this {
      this.handlers.set(event, handler);
      return this;
    }
    show(): void {
      this.shown += 1;
    }
  }
  return {
    Notification,
    BrowserWindow: { getFocusedWindow: () => electron.focused },
  };
});

import { showBackgroundNotice } from "../background-notice.js";
import { notificationOsState, resetNotificationOsStateForTests } from "../os-status.js";

beforeEach(() => {
  electron.instances.length = 0;
  electron.focused = null;
  electron.supported = true;
  resetNotificationOsStateForTests();
});

afterEach(() => {
  resetNotificationOsStateForTests();
});

describe("showBackgroundNotice", () => {
  it("shows nothing while a Vex window is focused", () => {
    electron.focused = {};
    expect(showBackgroundNotice({ title: "Vex needs you", body: "Vex has a question for you" })).toBe(false);
    expect(electron.instances).toEqual([]);
  });

  it("shows and wires the click in the background", () => {
    const onClick = vi.fn();
    expect(showBackgroundNotice({ title: "Vex needs you", body: "3 things are waiting", onClick })).toBe(true);
    const [shown] = electron.instances;
    expect(shown?.opts).toEqual({ title: "Vex needs you", body: "3 things are waiting" });
    expect(shown?.shown).toBe(1);
    shown?.handlers.get("click")?.();
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("records a refusal from the OS, and a later shown notice clears it", () => {
    showBackgroundNotice({ title: "Vex needs you", body: "1 approval waiting" });
    expect(notificationOsState(true)).toBe("available");
    electron.instances[0]?.handlers.get("failed")?.();
    expect(notificationOsState(true)).toBe("blocked");
    showBackgroundNotice({ title: "Vex needs you", body: "1 approval waiting" });
    electron.instances[1]?.handlers.get("show")?.();
    expect(notificationOsState(true)).toBe("available");
  });

  it("an unsupported system reads as unsupported, and shows nothing", () => {
    electron.supported = false;
    expect(showBackgroundNotice({ title: "Vex needs you", body: "1 approval waiting" })).toBe(false);
    expect(notificationOsState(false)).toBe("unsupported");
  });
});
