/**
 * A click on the "Vex needs you" system notification: main has brought the
 * window forward and names the item by ids, or names none. The shell opens
 * the item the way a Needs you key does, or the Needs you page. It never
 * decides anything.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import type { JSX } from "react";
import type { NeedsYouOpenEvent } from "@shared/schemas/needs-you.js";
import { useUiStore } from "../../../stores/uiStore.js";
import { useNeedsYouNoticeClicks } from "../needs-you-open.js";

function Probe(): JSX.Element {
  useNeedsYouNoticeClicks();
  return <div />;
}

let listener: ((event: NeedsYouOpenEvent) => void) | null = null;
const unsubscribe = vi.fn();

beforeEach(() => {
  listener = null;
  Object.defineProperty(window, "vex", {
    value: {
      system: {
        onOpenNeedsYou: (cb: (event: NeedsYouOpenEvent) => void) => {
          listener = cb;
          return unsubscribe;
        },
      },
    },
    configurable: true,
    writable: true,
  });
  useUiStore.setState({ shellRoute: { kind: "none" }, runtimeMode: "agent", activeSessionId: null });
});

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "vex");
});

const SESSION = "00000000-0000-4000-8000-00000000c001";

describe("useNeedsYouNoticeClicks", () => {
  it("opens the Needs you page when the notification named no item, or one that is gone", () => {
    render(<Probe />);
    listener?.({ item: null });
    expect(useUiStore.getState().shellRoute).toEqual({ kind: "needsYou", origin: null, approvalId: null });
  });

  it("opens the session a waiting question was asked in", () => {
    useUiStore.setState({ shellRoute: { kind: "settings", origin: null, section: null } });
    render(<Probe />);
    listener?.({ item: { kind: "question", sessionId: SESSION, projectId: null, approvalId: null } });
    const state = useUiStore.getState();
    expect(state.activeSessionId).toBe(SESSION);
    expect(state.runtimeMode).toBe("agent");
    expect(state.shellRoute).toEqual({ kind: "none" });
  });

  it("opens a stopped mission's session", () => {
    render(<Probe />);
    listener?.({ item: { kind: "recover", sessionId: SESSION, projectId: null, approvalId: null } });
    expect(useUiStore.getState().activeSessionId).toBe(SESSION);
  });

  it("opens a session-less or Studio approval on its own card in the Needs you page", () => {
    render(<Probe />);
    listener?.({ item: { kind: "approval", sessionId: null, projectId: null, approvalId: "appr-1" } });
    expect(useUiStore.getState().shellRoute).toEqual({ kind: "needsYou", origin: null, approvalId: "appr-1" });
    listener?.({
      item: { kind: "approval", sessionId: SESSION, projectId: "4f0c8a52-1d7e-4c1b-9b8e-1f2a3b4c5d6e", approvalId: "appr-2" },
    });
    expect(useUiStore.getState().shellRoute).toEqual({ kind: "needsYou", origin: null, approvalId: "appr-2" });
  });

  it("unsubscribes on unmount", () => {
    const { unmount } = render(<Probe />);
    unmount();
    expect(unsubscribe).toHaveBeenCalled();
  });
});
