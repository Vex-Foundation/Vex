/**
 * MemoryPanel render tests (stage 7-2a, memory-system S9 rewire).
 *
 * Verifies: the global long-term memory section renders sanitized rows and
 * exposes NO mutation affordances (lifecycle is manager-owned); the
 * session-scoped sections show a clear empty state AND issue NO session-scoped
 * query when no session is active; with an active session, memory + compaction
 * history render from their DTOs. The last group pins the R3 register
 * (docs/design/R3-MINIMAL.md sections 9.6 and 12): a sans section head, hairline
 * rows (title, tags, summary, date), the segmented filter, the loading word and
 * the ink callout, and no caps label or mono eyebrow.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createElement, type ReactNode } from "react";

const uiState = vi.hoisted(() => ({ activeSessionId: null as string | null }));

vi.mock("../../../stores/uiStore.js", () => ({
  useUiStore: (
    selector: (s: { activeSessionId: string | null }) => unknown,
  ) =>
    selector({
      activeSessionId: uiState.activeSessionId,
    }),
}));

const { MemoryPanel } = await import("../MemoryPanel.js");

const SESSION = "00000000-0000-4000-8000-0000000000d1";
const ISO = "2026-05-21T10:00:00.000Z";

function ok<T>(data: T) {
  return { ok: true as const, data };
}

const longMemoryListMock = vi.fn();
const listSessionMock = vi.fn();
const getStatsMock = vi.fn();
const listHistoryMock = vi.fn();
const modelsListMock = vi.fn();
const inspectorCandidatesMock = vi.fn();
const inspectorDecisionsMock = vi.fn();
const inspectorJobsSummaryMock = vi.fn();

function setVex(): void {
  Object.defineProperty(window, "vex", {
    configurable: true,
    writable: true,
    value: {
      longMemory: { list: longMemoryListMock },
      memoryInspector: {
        listCandidates: inspectorCandidatesMock,
        listDecisions: inspectorDecisionsMock,
        jobsSummary: inspectorJobsSummaryMock,
      },
      memory: { listSession: listSessionMock, getStats: getStatsMock },
      compaction: { listHistory: listHistoryMock },
      models: { listAvailable: modelsListMock },
    },
  });
}

function makeWrapper(client: QueryClient) {
  return function Wrapper({ children }: { readonly children: ReactNode }) {
    return createElement(QueryClientProvider, { client }, children);
  };
}

function freshClient(): QueryClient {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

afterEach(() => {
  vi.clearAllMocks();
  uiState.activeSessionId = null;
  // @ts-expect-error — test cleanup
  delete window.vex;
});

beforeEach(() => {
  // Default: no model configured → the privacy section shows its idle copy.
  // Tests that exercise the configured path override this.
  modelsListMock.mockResolvedValue(
    ok({ source: "unconfigured", models: [], fetchedAt: null }),
  );
  // S10 inspector defaults: empty pipeline. Tests that exercise the
  // inspector sections override these.
  inspectorCandidatesMock.mockResolvedValue(ok([]));
  inspectorDecisionsMock.mockResolvedValue(ok([]));
  inspectorJobsSummaryMock.mockResolvedValue(
    ok({
      countsByStatus: {
        pending: 0,
        running: 0,
        completed: 0,
        failed: 0,
        permanently_failed: 0,
        retired: 0,
      },
      recentJobs: [],
    }),
  );
});

describe("MemoryPanel", () => {
  it("renders long-memory audit fields (tags / source / maturity / created) without leaking raw narrative", async () => {
    longMemoryListMock.mockResolvedValue(
      ok([
        {
          id: 1,
          kind: "risk_rule",
          title: "Avoid X",
          summary: "Keep slippage low",
          tags: ["risk"],
          confidence: 0.8,
          status: "active",
          source: "observed",
          maturityState: "established",
          pinned: false,
          createdAt: ISO,
          updatedAt: ISO,
          // Injected raw column the panel must NEVER render even if present.
          content_md: "SECRET_MEMORY_ENTRY_BODY",
        },
      ]),
    );
    setVex();
    const { container } = render(createElement(MemoryPanel), {
      wrapper: makeWrapper(freshClient()),
    });

    await waitFor(() => {
      expect(screen.getByText("Avoid X")).not.toBeNull();
    });
    expect(screen.getByText("Keep slippage low")).not.toBeNull();
    // Audit fields required by 7-2a + S9 (maturity).
    expect(screen.getByText("#risk")).not.toBeNull();
    expect(screen.getByText("observed")).not.toBeNull();
    expect(screen.getByText("established")).not.toBeNull();
    expect(container.querySelector("[data-vex-created]")).not.toBeNull();
    // Raw narrative must never reach the DOM.
    expect(screen.queryByText("SECRET_MEMORY_ENTRY_BODY")).toBeNull();
  });

  it("exposes NO mutation affordances - lifecycle is manager-owned (S9/S10)", async () => {
    longMemoryListMock.mockResolvedValue(
      ok([
        {
          id: 1,
          kind: "risk_rule",
          title: "Avoid X",
          summary: "s",
          tags: [],
          confidence: null,
          status: "active",
          source: "observed",
          maturityState: "established",
          pinned: false,
          createdAt: ISO,
          updatedAt: ISO,
        },
      ]),
    );
    // Populate the S10 inspector sections too so the no-mutation pin
    // covers rendered rows, not just empty states.
    inspectorCandidatesMock.mockResolvedValue(
      ok([
        {
          id: "00000000-0000-4000-8000-0000000000c1",
          kind: "risk_rule",
          title: "Candidate Y",
          summary: "s",
          tags: [],
          source: "observed",
          confidence: null,
          importance: 5,
          sensitivity: "normal",
          evidenceStrength: "none",
          retrievalVisibility: "not_consolidated",
          status: "pending",
          recordedAt: ISO,
          promotedKnowledgeId: null,
          createdAt: ISO,
          updatedAt: ISO,
        },
      ]),
    );
    inspectorDecisionsMock.mockResolvedValue(
      ok([
        {
          id: "42",
          candidateId: "00000000-0000-4000-8000-0000000000c1",
          reconcileEntryId: null,
          jobId: 7,
          decisionVersion: 0,
          decisionType: "promote",
          rejectReason: null,
          promotedKnowledgeId: 12,
          supersedesKnowledgeId: null,
          mergeTargetKnowledgeId: null,
          outcomeVersion: null,
          inferenceProvider: null,
          inferenceModel: null,
          costUsd: null,
          decidedBy: "manager",
          decidedAt: ISO,
        },
      ]),
    );
    inspectorJobsSummaryMock.mockResolvedValue(
      ok({
        countsByStatus: {
          pending: 1,
          running: 0,
          completed: 0,
          failed: 0,
          permanently_failed: 0,
          retired: 0,
        },
        recentJobs: [
          {
            id: 3,
            jobKind: "consolidate",
            status: "pending",
            attemptCount: 0,
            maxAttempts: 3,
            wakePending: false,
            nextAttemptAt: ISO,
            itemsDone: 0,
            itemsFailed: 0,
            itemsTotal: 0,
            costUsd: null,
            llmCallCount: 0,
            createdAt: ISO,
            startedAt: null,
            completedAt: null,
          },
        ],
      }),
    );
    setVex();
    const { container } = render(createElement(MemoryPanel), {
      wrapper: makeWrapper(freshClient()),
    });

    await waitFor(() => {
      expect(screen.getByText("Avoid X")).not.toBeNull();
    });
    await waitFor(() => {
      expect(screen.getByText("Candidate Y")).not.toBeNull();
    });
    // The only buttons in the memory sections are the filter pills — a row
    // must never carry an action button (Archive/Invalidate died with S9;
    // the S10 inspector is read-only by doctrine).
    for (const section of [
      "long-memory",
      "memory-candidates",
      "memory-decisions",
      "memory-jobs",
    ]) {
      expect(
        container.querySelectorAll(`[data-vex-section="${section}"] li button`),
        section,
      ).toHaveLength(0);
    }
    expect(screen.queryByRole("button", { name: "Archive Avoid X" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Invalidate Avoid X" })).toBeNull();
    // No retry/reset affordances on the inspector either (filter pills are
    // type names like "Reject", so the pin targets action verbs only).
    expect(screen.queryByRole("button", { name: /retry/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /reset/i })).toBeNull();
    // Copy explains the manager owns the lifecycle.
    expect(screen.getByText(/managed automatically/i)).not.toBeNull();
  });

  it("shows empty hints AND issues no session-scoped query when no session is active", async () => {
    uiState.activeSessionId = null;
    longMemoryListMock.mockResolvedValue(ok([]));
    setVex();
    render(createElement(MemoryPanel), { wrapper: makeWrapper(freshClient()) });

    await waitFor(() => {
      expect(screen.getByText(/Open a session to view its memory/i)).not.toBeNull();
    });
    expect(
      screen.getByText(/Open a session to view its compaction history/i),
    ).not.toBeNull();
    // The session-scoped hooks must be disabled — no IPC for memory/compaction.
    expect(listSessionMock).not.toHaveBeenCalled();
    expect(getStatsMock).not.toHaveBeenCalled();
    expect(listHistoryMock).not.toHaveBeenCalled();
  });

  it("renders memory + compaction history for the active session", async () => {
    uiState.activeSessionId = SESSION;
    longMemoryListMock.mockResolvedValue(ok([]));
    getStatsMock.mockResolvedValue(
      ok({
        activeCount: 2,
        compactCount: 3,
        unresolvedOutstandingCount: 1,
        recentThemes: ["kyber"],
      }),
    );
    listSessionMock.mockResolvedValue(
      ok([
        {
          id: 7,
          theme: "kyber_timeout",
          themeSource: "chunker",
          entities: [],
          protocols: [],
          errorClasses: [],
          chains: [],
          tasks: [],
          importance: 7,
          confidence: 0.9,
          status: "active",
          checkpointGeneration: 3,
          sourceStartMessageId: 10,
          sourceEndMessageId: 40,
          outstandingOpenCount: 2,
          outstandingResolvedCount: 1,
          createdAt: ISO,
          // Injected raw narrative the panel must never render.
          body_md: "SECRET_MEMORY_BODY",
        },
      ]),
    );
    listHistoryMock.mockResolvedValue(
      ok([
        {
          checkpointGeneration: 3,
          status: "completed",
          sourceStartMessageId: 10,
          sourceEndMessageId: 40,
          chunksInserted: 2,
          createdAt: ISO,
          startedAt: ISO,
          completedAt: ISO,
        },
      ]),
    );
    setVex();
    const { container } = render(createElement(MemoryPanel), {
      wrapper: makeWrapper(freshClient()),
    });

    await waitFor(() => {
      expect(screen.getByText("kyber_timeout")).not.toBeNull();
    });
    // Outstanding shown as counts (never raw item text).
    expect(screen.getByText(/2 open \/ 1 done/i)).not.toBeNull();
    // Audit fields: confidence + a created-at element.
    expect(screen.getByText("conf 0.90")).not.toBeNull();
    expect(container.querySelector("[data-vex-created]")).not.toBeNull();
    // Raw narrative must never reach the DOM.
    expect(screen.queryByText("SECRET_MEMORY_BODY")).toBeNull();
    expect(listSessionMock).toHaveBeenCalled();
    expect(listHistoryMock).toHaveBeenCalled();
  });

  it("explains the Track-2 remote path and names the configured model (7-4)", async () => {
    longMemoryListMock.mockResolvedValue(ok([]));
    modelsListMock.mockResolvedValue(
      ok({
        source: "global_default",
        models: [
          {
            providerId: "openrouter",
            modelId: "anthropic/claude-opus-4-7",
            displayName: "Claude Opus 4.7",
            brand: "anthropic",
            contextLength: null,
            pricingInputPerMillion: null,
            pricingOutputPerMillion: null,
            reasoning: null,
            isDefault: true,
          },
        ],
        fetchedAt: null,
      }),
    );
    setVex();
    render(createElement(MemoryPanel), { wrapper: makeWrapper(freshClient()) });

    // Live model — the same AGENT_MODEL the chunker calls — named via OpenRouter.
    await waitFor(() => {
      expect(screen.getByText("anthropic/claude-opus-4-7")).not.toBeNull();
    });
    expect(screen.getByText(/via OpenRouter/i)).not.toBeNull();
    // Redaction disclosure: exact tiers, and the no-unredacted-payloads claim.
    // The copy must NOT imply zero transcript-derived text leaves the machine.
    expect(screen.getByText(/wallet seeds, private keys/i)).not.toBeNull();
    // A redacted transcript copy IS sent — the disclosure must not imply
    // that nothing transcript-derived leaves the machine. The emphasized
    // word lives in its own span; the surrounding phrase is contiguous.
    expect(screen.getByText("redacted")).not.toBeNull();
    expect(
      screen.getByText(/copy of that archived transcript/i),
    ).not.toBeNull();
    expect(
      screen.getByText(/never include unredacted memory payloads/i),
    ).not.toBeNull();
  });

  it("names the user's own provider by its preset, and says when it runs on this computer", async () => {
    longMemoryListMock.mockResolvedValue(ok([]));
    modelsListMock.mockResolvedValue(
      ok({
        source: "global_default",
        models: [
          {
            providerId: "openai-compatible",
            modelId: "qwen3:8b",
            displayName: "qwen3:8b",
            brand: null,
            contextLength: 32_768,
            pricingInputPerMillion: null,
            pricingOutputPerMillion: null,
            reasoning: null,
            isDefault: true,
          },
        ],
        fetchedAt: null,
      }),
    );
    setVex();
    const getEnvState = vi.fn().mockResolvedValue(
      ok({ provider: { configured: true, name: "openai-compatible", modelLabel: "qwen3:8b", endpointTag: null, preset: "ollama", keyStored: false } }),
    );
    (window as unknown as { vex: Record<string, unknown> }).vex.onboarding = { getEnvState };
    render(createElement(MemoryPanel), { wrapper: makeWrapper(freshClient()) });

    await waitFor(() => {
      expect(screen.getByText(/via Ollama, on this computer/i)).not.toBeNull();
    });
    expect(screen.getByText(/to your Ollama model/i)).not.toBeNull();
    expect(screen.queryByText(/OpenRouter/)).toBeNull();
  });

  it("shows the memory builder as idle when no model is configured (7-4)", async () => {
    longMemoryListMock.mockResolvedValue(ok([]));
    modelsListMock.mockResolvedValue(
      ok({ source: "unconfigured", models: [], fetchedAt: null }),
    );
    setVex();
    render(createElement(MemoryPanel), { wrapper: makeWrapper(freshClient()) });

    await waitFor(() => {
      expect(
        screen.getByText(/idle until a model provider is configured/i),
      ).not.toBeNull();
    });
  });
});

describe("MemoryPanel in the R3 register", () => {
  const ENTRY = {
    id: 1,
    kind: "risk_rule",
    title: "Avoid X",
    summary: "Keep slippage low",
    tags: ["risk"],
    confidence: 0.8,
    status: "active",
    source: "observed",
    maturityState: "established",
    pinned: false,
    createdAt: ISO,
    updatedAt: ISO,
  };

  it("heads each section with a sans title and no caps eyebrow", async () => {
    longMemoryListMock.mockResolvedValue(ok([ENTRY]));
    setVex();
    const { container } = render(createElement(MemoryPanel), {
      wrapper: makeWrapper(freshClient()),
    });
    await waitFor(() => {
      expect(screen.getByText("Avoid X")).not.toBeNull();
    });
    const titles = [...container.querySelectorAll("section h2")].map((node) => node.textContent);
    expect(titles).toEqual([
      "Long-term memory",
      "Memory candidates",
      "Manager decisions",
      "Memory jobs",
      "Session memory",
      "Compaction history",
      "Memory & privacy",
    ]);
    for (const heading of container.querySelectorAll("section h2")) {
      expect(heading.className).toBe("vex-mem-sec__title");
    }
    expect(container.querySelector(".uppercase, .vex-eyebrow, .vex-micro-label")).toBeNull();
  });

  it("draws a long-memory row as title, quiet tags with the summary, and the date at the right", async () => {
    longMemoryListMock.mockResolvedValue(ok([ENTRY]));
    setVex();
    const { container } = render(createElement(MemoryPanel), {
      wrapper: makeWrapper(freshClient()),
    });
    await waitFor(() => {
      expect(screen.getByText("Avoid X")).not.toBeNull();
    });
    const row = container.querySelector("[data-vex-long-memory-id]");
    expect(row?.className).toBe("vex-mem-row");
    expect(row?.querySelector(".vex-mem-row__t")?.textContent).toBe("Avoid X");
    const tags = [...(row?.querySelectorAll(".vex-mem-tag") ?? [])].map((node) => node.textContent);
    expect(tags).toEqual(["risk_rule", "active", "observed", "established", "conf 0.80", "#risk"]);
    expect(row?.querySelector(".vex-mem-row__m")?.textContent).toContain("Keep slippage low");
    expect(row?.querySelector(".vex-mem-row__r")?.getAttribute("title")).toBe(ISO);
  });

  it("counts the entries in the head and follows the search", async () => {
    longMemoryListMock.mockResolvedValue(
      ok([ENTRY, { ...ENTRY, id: 2, title: "Kyber timeout lesson" }]),
    );
    setVex();
    const { container } = render(createElement(MemoryPanel), {
      wrapper: makeWrapper(freshClient()),
    });
    const count = (): string | null =>
      container.querySelector('[data-vex-section="long-memory"] .vex-mem-sec__count')
        ?.textContent ?? null;
    await waitFor(() => {
      expect(count()).toBe("2 entries");
    });
    fireEvent.change(screen.getByLabelText("Search long-term memory"), {
      target: { value: "kyber" },
    });
    expect(count()).toBe("1 entry");
  });

  it("shows the chosen filter as pressed and changes it on a click", async () => {
    longMemoryListMock.mockResolvedValue(ok([ENTRY]));
    setVex();
    render(createElement(MemoryPanel), { wrapper: makeWrapper(freshClient()) });
    await waitFor(() => {
      expect(screen.getByText("Avoid X")).not.toBeNull();
    });
    const group = screen.getByRole("group", { name: "Filter long-term memory by status" });
    expect(within(group).getByRole("button", { name: "All", pressed: true })).not.toBeNull();
    fireEvent.click(within(group).getByRole("button", { name: "Archived" }));
    await waitFor(() => {
      expect(within(group).getByRole("button", { name: "Archived", pressed: true })).not.toBeNull();
    });
    expect(longMemoryListMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: "archived" }),
    );
  });

  it("loads with H3's hatch and word over cover rows (no blue line), then draws a failure as the ink callout", async () => {
    longMemoryListMock.mockImplementation(
      () => new Promise(() => undefined),
    );
    setVex();
    const { container, unmount } = render(createElement(MemoryPanel), {
      wrapper: makeWrapper(freshClient()),
    });
    const loading = container.querySelector(
      '[data-vex-section="long-memory"] .vex-mem-loading',
    );
    expect(loading?.getAttribute("role")).toBe("status");
    expect(loading?.getAttribute("aria-label")).toBe("Loading memory…");
    expect(loading?.querySelector(".vex-loading-word")?.textContent).toBe("Loading memory…");
    expect(loading?.querySelector(".vex-loading-word .vex-stripes")).not.toBeNull();
    expect(loading?.querySelectorAll("[data-vex-cover-rows] > li")).toHaveLength(2);
    // R3's loading line is gone.
    expect(loading?.querySelector(".vex-loader")).toBeNull();
    unmount();

    longMemoryListMock.mockReset();
    longMemoryListMock.mockResolvedValue({
      ok: false as const,
      error: { code: "internal", message: "Unable to load memory." },
    });
    setVex();
    render(createElement(MemoryPanel), { wrapper: makeWrapper(freshClient()) });
    const alert = await screen.findByRole("alert");
    expect(alert.getAttribute("data-vex-callout")).toBe("error");
    expect(alert.textContent).toContain("Unable to load memory.");
  });
});
