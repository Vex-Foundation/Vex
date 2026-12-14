import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SpendLimitsView } from "@shared/schemas/spend-limits.js";
import { spendLimitsKey, useSetSpendPause, useSpendLimits, useUpdateSpendLimits } from "../spend-limits.js";

const VIEW: SpendLimitsView = {
  perTradeUsd: 100,
  dailyUsd: 500,
  paused: false,
  usedLast24hUsd: 0,
  confirmedAt: null,
  revision: 2,
};

describe("spending limits hooks", () => {
  let queryClient: QueryClient;
  afterEach(() => queryClient.clear());
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );

  function install(overrides: Record<string, unknown> = {}) {
    let push: ((view: SpendLimitsView) => void) | null = null;
    const off = vi.fn();
    const settings = {
      getSpendLimits: vi.fn(async () => ({ ok: true, data: VIEW })),
      updateSpendLimits: vi.fn(async () => ({ ok: true, data: { ...VIEW, perTradeUsd: 50, revision: 3 } })),
      setSpendPause: vi.fn(async () => ({ ok: true, data: { ...VIEW, paused: true, revision: 3 } })),
      onSpendLimitsChanged: vi.fn((cb: (view: SpendLimitsView) => void) => {
        push = cb;
        return off;
      }),
      ...overrides,
    };
    Object.defineProperty(window, "vex", { configurable: true, value: { settings } });
    const emit = (view: SpendLimitsView): void => {
      if (push === null) throw new Error("not subscribed");
      push(view);
    };
    return { settings, emit, off };
  }

  it("reads once and stays live on the change event, ignoring an older revision", async () => {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { emit, off } = install();
    const { result, unmount } = renderHook(() => useSpendLimits(), { wrapper });
    await waitFor(() => expect(result.current.data).toEqual({ ok: true, data: VIEW }));

    act(() => emit({ ...VIEW, usedLast24hUsd: 320 }));
    await waitFor(() => expect(result.current.data).toEqual({ ok: true, data: { ...VIEW, usedLast24hUsd: 320 } }));

    act(() => emit({ ...VIEW, revision: 1, perTradeUsd: 999 }));
    expect(queryClient.getQueryData(spendLimitsKey())).toEqual({ ok: true, data: { ...VIEW, usedLast24hUsd: 320 } });

    unmount();
    expect(off).toHaveBeenCalledTimes(1);
  });

  it("an update never retries, and marks the held view stale on a refusal", async () => {
    queryClient = new QueryClient();
    const refusal = {
      ok: false,
      error: {
        code: "spend.reauth_failed",
        domain: "settings",
        message: "no",
        retryable: true,
        userActionable: true,
        redacted: true,
        correlationId: "c",
      },
    };
    const updateSpendLimits = vi.fn(async () => refusal);
    install({ updateSpendLimits });
    queryClient.setQueryData(spendLimitsKey(), { ok: true, data: VIEW });
    const { result } = renderHook(() => useUpdateSpendLimits(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({
        perTradeUsd: 900,
        dailyUsd: 500,
        expectedRevision: 2,
        reauth: { kind: "biometric" },
      });
    });
    expect(updateSpendLimits).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(queryClient.getQueryState(spendLimitsKey())?.isInvalidated).toBe(true));
  });

  it("Pause all stores main's view", async () => {
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
    install();
    const { result } = renderHook(() => useSetSpendPause(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({ paused: true, expectedRevision: 2 });
    });
    expect(queryClient.getQueryData(spendLimitsKey())).toEqual({ ok: true, data: { ...VIEW, paused: true, revision: 3 } });
  });
});
