/**
 * One opening, one answer (useSpendChange.ts): a password or a touch applies
 * only to the opening of "Confirm it's you" it was sent for, and only while
 * that opening is open. A submit kept from an earlier opening, or an answer
 * that comes back after Cancel, runs no `onDone` and sends nothing more; the
 * limits are read again so the screen shows what main holds.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import type { JSX, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Result } from "@shared/ipc/result.js";
import type { SpendLimitsView, UpdateSpendLimitsInput } from "@shared/schemas/spend-limits.js";
import { useSpendChange, type SpendChange } from "../useSpendChange.js";
import { installSpendBridge, LIMITS, okView, refusal, TOUCH_READY, type SpendBridge } from "./spend-bridge.js";

const SENTINEL = "vex-sentinel-SPEND-OPENING-0xBEEF";
const RAISE: SpendChange = { kind: "limits", perTradeUsd: 100, dailyUsd: 900 };
const RAISED: SpendLimitsView = { ...LIMITS, dailyUsd: 900, revision: 4 };
const CELL = { x: 900, y: 512, width: 56, height: 40 };

let client: QueryClient;
let bridge: SpendBridge;
let cancelEmbedded: ReturnType<typeof vi.fn<(input?: unknown) => Promise<Result<Record<string, never>>>>>;

function wrapper({ children }: { readonly children: ReactNode }): JSX.Element {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function passwordCalls(): UpdateSpendLimitsInput[] {
  return bridge.updateSpendLimits.mock.calls.flatMap(([input]) => (input.reauth?.kind === "password" ? [input] : []));
}

function hook(): ReturnType<typeof renderHook<ReturnType<typeof useSpendChange>, unknown>> {
  return renderHook(() => useSpendChange(), { wrapper });
}

async function open(result: { readonly current: ReturnType<typeof useSpendChange> }, onDone: (view: SpendLimitsView) => void): Promise<void> {
  await act(async () => {
    await result.current.send(RAISE, LIMITS.revision, onDone);
  });
  expect(result.current.reauth.open).toBe(true);
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  cancelEmbedded = vi.fn(async () => ({ ok: true, data: {} }));
  bridge = installSpendBridge(LIMITS, TOUCH_READY, { biometricUnlock: { cancelEmbedded } });
  bridge.updateSpendLimits.mockImplementation((input) =>
    Promise.resolve(input.reauth === undefined ? refusal("spend.reauth_required") : okView(RAISED)),
  );
});

afterEach(() => {
  cleanup();
  client.clear();
  Reflect.deleteProperty(window, "vex");
});

describe("Confirm it's you: one opening, one answer", () => {
  it("a submit kept from an opening that was cancelled sends nothing and runs no onDone", async () => {
    const onDone = vi.fn();
    const { result } = hook();
    await open(result, onDone);
    const staleSubmit = result.current.reauth.submit;
    const staleOpening = result.current.reauth.opening;
    act(() => {
      result.current.reauth.cancel();
    });
    expect(result.current.reauth.open).toBe(false);
    await act(async () => {
      await staleSubmit({ kind: "password", password: SENTINEL }, staleOpening);
    });
    expect(passwordCalls()).toEqual([]);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("reopened after a cancel: a submit from the earlier opening never applies to the new one", async () => {
    const first = vi.fn();
    const second = vi.fn();
    const { result } = hook();
    await open(result, first);
    const staleSubmit = result.current.reauth.submit;
    const staleOpening = result.current.reauth.opening;
    act(() => {
      result.current.reauth.cancel();
    });
    await open(result, second);
    expect(result.current.reauth.opening).not.toBe(staleOpening);
    await act(async () => {
      await staleSubmit({ kind: "password", password: SENTINEL }, staleOpening);
    });
    expect(passwordCalls()).toEqual([]);
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
    // The new opening is untouched and still answers its own password.
    expect(result.current.reauth.open).toBe(true);
    await act(async () => {
      await result.current.reauth.submit({ kind: "password", password: SENTINEL }, result.current.reauth.opening);
    });
    expect(passwordCalls()).toHaveLength(1);
    expect(second).toHaveBeenCalledWith(RAISED);
    expect(first).not.toHaveBeenCalled();
  });

  it("Cancel stops the glyph at once, before any answer, and a touch that still lands runs no onDone", async () => {
    let answerTouch: (result: Result<SpendLimitsView>) => void = () => undefined;
    bridge.updateSpendLimits.mockImplementation((input) => {
      if (input.reauth === undefined) return Promise.resolve(refusal("spend.reauth_required"));
      return new Promise((resolve) => {
        answerTouch = resolve;
      });
    });
    const onDone = vi.fn();
    const { result } = hook();
    await open(result, onDone);
    let touch: Promise<unknown> = Promise.resolve();
    act(() => {
      touch = result.current.reauth.listen({ rect: CELL }, result.current.reauth.opening);
    });
    await waitFor(() => expect(bridge.updateSpendLimits).toHaveBeenCalledTimes(2));
    const reread = vi.spyOn(client, "invalidateQueries");
    act(() => {
      result.current.reauth.cancel();
    });
    // Sent in the same task as the press, not after the dialog's cleanup.
    expect(cancelEmbedded).toHaveBeenCalledWith({ purpose: "reauth" });
    expect(result.current.reauth.open).toBe(false);
    // Main wrote anyway (a race it should refuse): the answer is not applied
    // to anything, and the limits are read again to show the truth.
    await act(async () => {
      answerTouch(okView(RAISED));
      await touch;
    });
    expect(onDone).not.toHaveBeenCalled();
    expect(result.current.reauth.open).toBe(false);
    expect(reread).toHaveBeenCalledWith({ queryKey: ["settings", "spendLimits"] });
  });

  it("Confirm holds the dialog: Cancel while the password is on its way does nothing, and the answer applies once", async () => {
    let answerPassword: (result: Result<SpendLimitsView>) => void = () => undefined;
    bridge.updateSpendLimits.mockImplementation((input) => {
      if (input.reauth === undefined) return Promise.resolve(refusal("spend.reauth_required"));
      return new Promise((resolve) => {
        answerPassword = resolve;
      });
    });
    const onDone = vi.fn();
    const { result } = hook();
    await open(result, onDone);
    let submit: Promise<void> = Promise.resolve();
    act(() => {
      submit = result.current.reauth.submit({ kind: "password", password: SENTINEL }, result.current.reauth.opening);
    });
    // Confirm holds the dialog: Cancel does nothing while it works.
    expect(result.current.reauth.busy).toBe(true);
    act(() => {
      result.current.reauth.cancel();
    });
    expect(result.current.reauth.open).toBe(true);
    await act(async () => {
      answerPassword(okView(RAISED));
      await submit;
    });
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(result.current.reauth.open).toBe(false);
  });
});
