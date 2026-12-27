/**
 * The title bar's two cells, in every mode, and its place in the window
 * (docs/design/R3-MINIMAL.md section 3): a 44px drag row whose left cell says
 * where you are and whose right cluster holds the page keys, the Studio host
 * pill and Notices; on the Lighter desk, Notices alone. Needs you has no
 * header control (H3-DESKTOP.md section 4.8): the console carries it, and the
 * header only says a rise, once, in every mode.
 *
 * The cells divide by WHOSE they are. `MissionRail`, `SessionExportControl`
 * and the session title are scoped to a session, and a session belongs to the
 * agent shell: `activeSessionId` survives a mode switch, so in Studio they
 * would otherwise paint a session's badge, key and name over a project
 * workspace that has nothing to do with them. The Needs you announcer is the
 * opposite: one app-wide list, said in whichever mode the user is in. And the approvals
 * sync is mounted once, outside the cluster, in every mode. These tests assert
 * all of it rather than trusting it.
 */

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Result } from "@shared/ipc/result.js";
import type { StudioHostStatus } from "@shared/schemas/studio.js";
import type { SessionListItem } from "@shared/schemas/sessions.js";
import type { UseQueryResult } from "@tanstack/react-query";
import type { ShellRoute } from "../../../stores/uiStore/shell-route.js";
import { makeError, makeHostStatus } from "../studio/__tests__/studio-fixtures.js";

const SESSION = "44444444-4444-4444-8444-444444444444";
const PROJECT = "55555555-5555-4555-8555-555555555555";

/** The Studio host status, driven directly. */
const useStudioHostStatusMock = vi.fn<
  () => Partial<UseQueryResult<Result<StudioHostStatus>>>
>();
vi.mock("../../../lib/api/studio.js", () => ({
  useStudioHostStatus: () => useStudioHostStatusMock(),
}));

const reads = vi.hoisted(() => ({
  session: null as SessionListItem | null,
  project: null as { name: string; permission: "restricted" | "full" } | null,
  needsYouCount: 3 as number | null,
}));
vi.mock("../../../lib/api/sessions.js", () => ({
  useSessionModel: () => ({ data: undefined }),
  useSession: (id: string | null) => ({
    data: id === null ? undefined : { ok: true, data: reads.session },
  }),
}));
vi.mock("../../../lib/api/projects.js", () => ({
  useProject: (id: string | null) => ({
    data: id === null ? undefined : { ok: true, data: reads.project },
  }),
}));

/** The cluster's parts have their own suites; stub them so this file asserts
 * the TITLE BAR's composition, not their internals. */
vi.mock("../MissionRail.js", () => ({
  MissionRail: ({ activeSessionId }: { activeSessionId: string | null }) =>
    activeSessionId === null ? null : <div data-testid="mission-rail" />,
}));
vi.mock("../CloudContinueControl.js", () => ({
  CloudContinueControl: ({ activeSessionId }: { activeSessionId: string | null }) =>
    activeSessionId === null ? null : <div data-testid="cloud-continue" />,
}));
vi.mock("../SessionExportControl.js", () => ({
  SessionExportControl: ({ activeSessionId }: { activeSessionId: string | null }) =>
    activeSessionId === null ? null : <div data-testid="export-control" />,
}));
vi.mock("../NotificationCenter.js", () => ({
  NotificationCenter: () => <div data-testid="notices" />,
}));
vi.mock("../GlobalApprovals.js", () => ({
  GlobalApprovalsSync: () => <div data-testid="approvals-sync" />,
}));
vi.mock("../useChatMarks.js", () => ({
  ChatMarksSync: () => <div data-testid="chat-marks-sync" />,
}));
vi.mock("../../vex/useVexPresence.js", () => ({
  useNeedsYou: () => ({
    status: "ready",
    count: reads.needsYouCount,
    items: [],
    retry: () => undefined,
    retrying: false,
  }),
}));

const { RunningHead, titleBarPageOf } = await import("../RunningHead.js");
const { useUiStore } = await import("../../../stores/uiStore.js");

type HeadProps = Parameters<typeof RunningHead>[0];

function renderHead(
  mode: "agent" | "studio" | "lighter",
  activeSessionId: string | null = null,
  extra: Partial<Pick<HeadProps, "empty" | "vex">> = {},
): HTMLElement {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <RunningHead runtimeMode={mode} activeSessionId={activeSessionId} {...extra} />
    </QueryClientProvider>,
  );
  const head = view.container.querySelector<HTMLElement>("[data-vex-area='shell-status-strip']");
  if (head === null) throw new Error("title bar missing");
  return head;
}

function session(over: Partial<SessionListItem> = {}): SessionListItem {
  return {
    id: SESSION,
    mode: "agent",
    permission: "restricted",
    title: "Portfolio check",
    initialGoal: null,
    startedAt: "2026-10-17T10:00:00.000Z",
    endedAt: null,
    missionStatus: null,
    pinnedAt: null,
    ...over,
  };
}

function title(): string | null | undefined {
  return document.querySelector("[data-vex-area='title-bar-title']")?.textContent;
}

beforeEach(() => {
  useStudioHostStatusMock.mockReset();
  useStudioHostStatusMock.mockReturnValue({
    data: { ok: true, data: makeHostStatus() },
  });
  reads.session = session();
  reads.project = { name: "vault-tools", permission: "full" };
  reads.needsYouCount = 3;
  useUiStore.setState({
    shellRoute: { kind: "none" },
    activeProjectId: null,
    runtimeMode: "agent",
    vexOpenChat: true,
    vexOpenPages: false,
  });
});

afterEach(() => {
  cleanup();
});

describe("the left cell", () => {
  it("names the session and its mode", () => {
    renderHead("agent", SESSION);
    expect(title()).toBe("Portfolio checkAgent · Restricted");
  });

  it("names a mission session's mode and access", () => {
    reads.session = session({ mode: "mission", permission: "full" });
    renderHead("agent", SESSION);
    expect(title()).toBe("Portfolio checkMission · Full access");
  });

  it("sets the mission badge after the title", () => {
    const head = renderHead("agent", SESSION);
    const titleEl = head.querySelector("[data-vex-area='title-bar-title']");
    expect(titleEl?.parentElement?.className).toBe("vex-running-head__start");
    expect(titleEl?.nextElementSibling?.getAttribute("data-testid")).toBe("mission-rail");
  });

  it("says nothing on the welcome", () => {
    renderHead("agent", null, { empty: true });
    expect(title()).toBeUndefined();
  });

  it("leaves a top-level page's name to its own h1, and keeps a subpage's crumb", () => {
    expect(titleBarPageOf({ kind: "none" })).toBeNull();
    for (const route of [
      { kind: "portfolio", origin: null },
      { kind: "needsYou", origin: null },
      { kind: "watchlist", origin: null },
      { kind: "agentScan", origin: null, sessionId: null },
      { kind: "settings", origin: null, section: null },
    ] satisfies ShellRoute[]) {
      useUiStore.setState({ shellRoute: route });
      const head = renderHead("agent", SESSION);
      expect(title(), route.kind).toBeUndefined();
      // Not the session's title either: the cell stands empty over a page.
      expect(head.textContent).not.toContain("Portfolio check");
      cleanup();
    }

    useUiStore.setState({ shellRoute: { kind: "assets", origin: null, sessionId: null } });
    renderHead("agent", SESSION);
    expect(title()).toBe("Portfolio/All assets");
    cleanup();

    // Agent Scan is a nav row of its own, so it has no crumb; All assets is
    // Portfolio's subpage.
    const scan: ShellRoute = { kind: "agentScan", origin: null, sessionId: null };
    expect(titleBarPageOf(scan)?.name).toBe("Agent Scan");
    expect(titleBarPageOf(scan)?.parents).toEqual([]);
    const assets: ShellRoute = { kind: "assets", origin: null, sessionId: null };
    expect(titleBarPageOf(assets)?.parents.map((parent) => parent.label)).toEqual(["Portfolio"]);
  });

  it("leaves Memory's name and its Read-only word to the page's own head", () => {
    useUiStore.setState({ shellRoute: { kind: "memory", origin: null } });
    renderHead("agent", SESSION);
    expect(title()).toBeUndefined();
    expect(screen.queryByText("Read-only")).toBeNull();
  });

  it("in Studio too, leaves a top-level page's name to its h1 and keeps a subpage's crumb", () => {
    reads.project = { name: "vex-core", permission: "full" };
    useUiStore.setState({ activeProjectId: PROJECT });
    for (const route of [
      { kind: "settings", origin: null, section: null },
      { kind: "needsYou", origin: null },
      { kind: "portfolio", origin: null },
      { kind: "board", origin: null },
      { kind: "agentScan", origin: null, sessionId: null },
    ] satisfies ShellRoute[]) {
      useUiStore.setState({ shellRoute: route });
      const head = renderHead("studio", SESSION);
      expect(title(), route.kind).toBeUndefined();
      // Not the project's title either: the cell stands empty over a page.
      expect(head.textContent, route.kind).not.toContain("vex-core");
      cleanup();
    }
    // A subpage keeps its crumb, the way up besides Escape.
    useUiStore.setState({ shellRoute: { kind: "assets", origin: null, projectId: PROJECT } });
    renderHead("studio", SESSION);
    expect(title()).toBe("Portfolio/Project assets: vex-core");
    cleanup();
    // With no page open the project keeps its title.
    useUiStore.setState({ shellRoute: { kind: "none" } });
    renderHead("studio", SESSION);
    expect(title()).toBe("vex-coreStudio · Full access");
  });

  it("opens its right cluster with the slot a page's own keys land in (Portfolio's refresh)", () => {
    useUiStore.setState({ shellRoute: { kind: "portfolio", origin: null } });
    const head = renderHead("agent", SESSION);
    const flank = head.querySelector(".vex-running-head__flank");
    expect(flank?.firstElementChild?.getAttribute("data-vex-area")).toBe("title-bar-page-keys");
  });

  it("names a project's register by its project, as the register's own dialog does", () => {
    reads.project = { name: "vex-core", permission: "full" };
    useUiStore.setState({
      shellRoute: { kind: "assets", origin: null, sessionId: null, projectId: PROJECT },
    });
    renderHead("studio", SESSION);
    expect(title()).toBe("Portfolio/Project assets: vex-core");
    expect(screen.getByText("Project assets: vex-core").getAttribute("aria-current")).toBe("page");
    cleanup();

    // until the projects read answers it says only what kind of register it is
    reads.project = null;
    renderHead("studio", SESSION);
    expect(title()).toBe("Portfolio/Project assets");
  });

  it("draws a subpage's crumb: each parent a link up to it, the page itself current", () => {
    useUiStore.setState({
      shellRoute: {
        kind: "tokenHistory",
        origin: null,
        token: { chainId: 8453, tokenAddress: "0xabc", symbol: "USDC", tokenName: "USD Coin" },
        returnTo: { kind: "assets", sessionId: null },
      },
    });
    renderHead("agent", SESSION);
    const crumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(crumb.getAttribute("data-vex-area")).toBe("title-bar-title");
    expect(title()).toBe("Portfolio/All assets/USD Coin history");
    expect(screen.getByText("USD Coin history").getAttribute("aria-current")).toBe("page");

    fireEvent.click(screen.getByRole("button", { name: "All assets" }));
    expect(useUiStore.getState().shellRoute).toEqual({
      kind: "assets",
      origin: null,
      sessionId: null,
    });
    fireEvent.click(screen.getByRole("button", { name: "Portfolio" }));
    expect(useUiStore.getState().shellRoute).toEqual({ kind: "portfolio", origin: null });
  });

  it("names the Studio project and its access, never the agent session", () => {
    useUiStore.setState({ activeProjectId: PROJECT });
    renderHead("studio", SESSION);
    expect(title()).toBe("vault-toolsStudio · Full access");
  });
});

/**
 * Lets a deliberately malformed route reach the store's typed seam: it checks
 * only the `kind` the title cell switches on, so the rest stays as wrong as
 * the test means it to be.
 */
function hasRouteKind(value: unknown): value is ShellRoute {
  return typeof value === "object" && value !== null && "kind" in value;
}

describe("the title cell's own boundary", () => {
  it("a malformed token history route degrades the crumb and never throws", () => {
    // Built as `unknown`, then narrowed by its kind alone, never cast: the
    // route has no token and no return point on purpose.
    const malformed: unknown = { kind: "tokenHistory", origin: null };
    if (!hasRouteKind(malformed)) throw new Error("the malformed route lost its kind");
    useUiStore.setState({ shellRoute: malformed });
    renderHead("agent", SESSION);
    expect(title()).toBe("Portfolio/Token history");
  });

  it("a title that throws empties its cell and leaves the rest of the title bar standing", () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      reads.session = Object.defineProperty(session(), "title", {
        get: () => {
          throw new Error("title read failed");
        },
      });
      const head = renderHead("agent", SESSION);
      expect(head.querySelector("[data-vex-title-failed]")).not.toBeNull();
      expect(title()).toBeUndefined();
      // Everything else keeps working: the approvals sync, the Needs you
      // announcer.
      expect(screen.getByTestId("approvals-sync")).toBeTruthy();
      expect(head.querySelector("[data-vex-area='needs-you-announcer']")).not.toBeNull();
      expect(screen.getByTestId("mission-rail")).toBeTruthy();
    } finally {
      quiet.mockRestore();
    }
  });
});

describe("the page close key", () => {
  it("is absent in agent mode, where the nav is the way back", () => {
    useUiStore.setState({ shellRoute: { kind: "settings", origin: null, section: null } });
    renderHead("agent", SESSION);
    expect(screen.queryByRole("button", { name: "Close Settings" })).toBeNull();
  });

  it("closes a top-level page in Studio, where nothing else leads back", () => {
    useUiStore.setState({ shellRoute: { kind: "settings", origin: null, section: null } });
    renderHead("studio", SESSION);
    fireEvent.click(screen.getByRole("button", { name: "Close Settings" }));
    expect(useUiStore.getState().shellRoute).toEqual({ kind: "none" });
  });

  it("closes the Needs you page in Studio, the key the page itself no longer draws", () => {
    useUiStore.setState({ shellRoute: { kind: "needsYou", origin: null } });
    renderHead("studio", SESSION);
    fireEvent.click(screen.getByRole("button", { name: "Close Needs you" }));
    expect(useUiStore.getState().shellRoute).toEqual({ kind: "none" });
  });

  it("is absent on a subpage, whose crumb parent is the way back", () => {
    useUiStore.setState({ shellRoute: { kind: "assets", origin: null, projectId: PROJECT } });
    renderHead("studio", SESSION);
    expect(screen.queryByRole("button", { name: /^Close / })).toBeNull();
    expect(screen.getByRole("button", { name: "Portfolio" })).not.toBeNull();
  });
});

describe("the Studio host cell", () => {
  it("sits in the cluster in Studio, and nowhere else", () => {
    renderHead("studio");
    const cell = screen.getByLabelText(/Vex Studio host status$/);
    // Our approved Studio plate: the state over its figure, in two lines;
    // the whole word stays the control's name.
    expect(cell.getAttribute("aria-label")).toContain("Running · 2 connected");
    expect(cell.querySelector(".vex-tb-hostcell__state")?.textContent).toBe("Running");
    expect(cell.querySelector(".vex-tb-hostcell__figure")?.textContent).toBe("2 connected");
    cleanup();
    renderHead("agent", SESSION);
    expect(screen.queryByLabelText(/Vex Studio host status$/)).toBeNull();
  });

  it("opens its card in the title bar", () => {
    useStudioHostStatusMock.mockReturnValue({
      data: { ok: true, data: makeHostStatus({ state: "locked" }) },
    });
    renderHead("studio");
    const pill = screen.getByLabelText(/Vex Studio host status$/);
    expect(pill.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(pill);
    expect(
      screen.getByRole("group", { name: "Vex Studio host status details" }).textContent,
    ).toContain("Vex is locked");
  });

  it.each([
    [makeHostStatus({ connectionCount: 0 }), "Running · 0 connected", null],
    [makeHostStatus({ connectionCount: 16, atCapacity: true }), "Running at capacity", null],
    [makeHostStatus({ state: "locked" }), "Locked", null],
    [makeHostStatus({ state: "starting" }), "Starting", null],
    [
      makeHostStatus({ state: "unavailable", cause: "starting" }),
      "Unavailable",
      "Vex Studio is still starting up.",
    ],
    [
      makeHostStatus({ state: "unavailable", cause: "fence_uninitialized" }),
      "Unavailable",
      "Vex Studio cannot accept approvals yet, so it is not serving calls.",
    ],
    [
      makeHostStatus({ state: "unavailable", cause: "shutting_down" }),
      "Unavailable",
      "Vex is shutting down, so Studio has stopped serving calls.",
    ],
    [
      makeHostStatus({ state: "unavailable", cause: "not_configured" }),
      "Unavailable",
      "No agent executor is installed, so Vex Studio has nothing to serve.",
    ],
    [
      makeHostStatus({ state: "unavailable", cause: "endpoint_unavailable" }),
      "Unavailable",
      "Vex Studio could not open its local endpoint on this machine.",
    ],
  ])("renders %o as its word and cause", (status, word, cause) => {
    useStudioHostStatusMock.mockReturnValue({ data: { ok: true, data: status } });
    renderHead("studio");
    const pill = screen.getByLabelText(/Vex Studio host status$/);
    expect(pill.getAttribute("aria-label")).toContain(word);
    if (cause !== null) {
      // The cause reaches BOTH audiences: assistive tech hears it from the
      // live region, a pointer or keyboard user reads it in the card. The head
      // also mounts the notification announcer's live regions, so the
      // assertion is over every polite region rather than "the" one.
      expect(
        screen
          .getAllByRole("status")
          .map((el) => el.textContent ?? "")
          .join(" "),
      ).toContain(cause);
      fireEvent.click(pill);
      expect(
        screen.getByRole("group", { name: "Vex Studio host status details" }).textContent,
      ).toContain(cause);
    }
  });

  it("distinguishes a read still in flight from a read that FAILED", () => {
    useStudioHostStatusMock.mockReturnValue({ data: undefined });
    renderHead("studio");
    expect(screen.getByLabelText(/Vex Studio host status$/).textContent).toContain("Checking");
    cleanup();

    useStudioHostStatusMock.mockReturnValue({
      data: { ok: false, error: makeError("nope") },
    });
    renderHead("studio");
    const pill = screen.getByLabelText(/Vex Studio host status$/);
    expect(pill.textContent).toContain("Unknown");
    fireEvent.click(pill);
    expect(
      screen.getByRole("group", { name: "Vex Studio host status details" }).textContent,
    ).toContain("Vex could not read the Studio host status.");
  });
});

describe("the right cluster", () => {
  it("keeps the spec's order: page keys, Notices; no Needs you control and no chip in the header", () => {
    const head = renderHead("agent", SESSION);
    const flank = head.querySelector(".vex-running-head__flank");
    const order = Array.from(flank?.querySelectorAll("[data-testid]") ?? []).map((el) =>
      el.getAttribute("data-testid"),
    );
    expect(order).toEqual(["cloud-continue", "export-control", "notices"]);
    // Needs you is the console's (H3-DESKTOP.md section 4.8): R3's
    // "Needs you · N" control is gone from the title cell.
    expect(head.querySelector("[data-vex-area='needs-you-control']")).toBeNull();
    // The Vex key has the header's own cell over the Vex column
    // (H3-DESKTOP.md section 1.3, `ShellHeader`): the running head draws the
    // title cell alone, and no chip.
    expect(document.querySelector("[data-vex-head-cell='vex-key']")).toBeNull();
  });

  it("on the desk keeps only Notices in the cluster: Needs you is the console's, no export, no chip", () => {
    renderHead("lighter", SESSION, { vex: { open: true, onToggle: () => undefined } });
    const flank = document.querySelector(".vex-running-head__flank");
    const order = Array.from(flank?.querySelectorAll("[data-testid]") ?? []).map((el) =>
      el.getAttribute("data-testid"),
    );
    expect(order).toEqual(["notices"]);
  });

  it("says a Needs you rise in EVERY mode, the welcome and the desk included, once", () => {
    for (const [mode, sessionId, extra] of [
      ["agent", SESSION, {}],
      ["studio", SESSION, {}],
      ["lighter", SESSION, {}],
      ["agent", null, { empty: true }],
    ] as const) {
      const head = renderHead(mode, sessionId, extra);
      const regions = head.querySelectorAll("[data-vex-area='needs-you-announcer']");
      expect(regions).toHaveLength(1);
      expect(regions[0]?.getAttribute("role")).toBe("status");
      expect(head.querySelector("[data-vex-area='needs-you-control']")).toBeNull();
      cleanup();
    }
  });

  it("the session-scoped parts render nothing without a session", () => {
    renderHead("studio", null);
    expect(screen.queryByTestId("mission-rail")).toBeNull();
    expect(screen.queryByTestId("export-control")).toBeNull();
    expect(screen.queryByTestId("cloud-continue")).toBeNull();
  });

  it("STUDIO gets no session parts even when a session is still selected", () => {
    // The store keeps the agent selection across a mode switch (so switching
    // back returns to it), so "no session id" is not what silences these here:
    // the title bar has to hand them null itself.
    renderHead("studio", SESSION);
    expect(screen.queryByTestId("mission-rail")).toBeNull();
    expect(screen.queryByTestId("export-control")).toBeNull();
    expect(screen.queryByTestId("cloud-continue")).toBeNull();
    // ... and the app-wide list's voice is NOT gated with them.
    expect(document.querySelector("[data-vex-area='needs-you-announcer']")).not.toBeNull();
  });

  it("mounts the approvals sync exactly once, outside the cluster, in every mode", () => {
    for (const mode of ["agent", "studio", "lighter"] as const) {
      renderHead(mode, SESSION);
      const syncs = document.querySelectorAll("[data-testid='approvals-sync']");
      expect(syncs).toHaveLength(1);
      expect(syncs[0]?.closest(".vex-running-head__flank")).toBeNull();
      cleanup();
    }
  });

  it("mounts the chats list's marks sync exactly once, outside the cluster, in every mode", () => {
    for (const mode of ["agent", "studio", "lighter"] as const) {
      renderHead(mode, SESSION);
      const syncs = document.querySelectorAll("[data-testid='chat-marks-sync']");
      expect(syncs).toHaveLength(1);
      expect(syncs[0]?.closest(".vex-running-head__flank")).toBeNull();
      cleanup();
    }
  });
});

describe("the head row", () => {
  it("is the header's title cell, a window drag region", () => {
    // The header element itself is the frame's (`ShellHeader`), and so is
    // the Vex key's cell; the running head draws the title cell inside it.
    const head = renderHead("agent", SESSION);
    expect(head.tagName).toBe("DIV");
    expect(head.getAttribute("data-vex-head-cell")).toBe("title");
    expect(head.classList.contains("vex-running-head")).toBe(true);
    expect(head.classList.contains("vex-drag")).toBe(true);
  });

  it("clears its rule on the welcome stage only", () => {
    expect(renderHead("agent", null, { empty: true }).hasAttribute("data-empty")).toBe(true);
    expect(renderHead("agent", SESSION).hasAttribute("data-empty")).toBe(false);
  });

  it("has no centre word and no gutter fold any more", () => {
    const head = renderHead("agent", SESSION);
    expect(head.querySelector(".vex-running-head__centre")).toBeNull();
    expect(head.querySelector("[data-vex-running-head-fold]")).toBeNull();
    expect(head.querySelector("[data-vex-tape-state]")).toBeNull();
  });

  it("is the desk's title cell on the Lighter desk, the desk's head first", () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(
      <QueryClientProvider client={client}>
        <RunningHead
          runtimeMode="lighter"
          activeSessionId={SESSION}
          deskHead={<span data-testid="desk-head">Lighter</span>}
        />
      </QueryClientProvider>,
    );
    const head = view.container.querySelector<HTMLElement>("[data-vex-area='shell-status-strip']");
    expect(head?.getAttribute("data-vex-head-cell")).toBe("title");
    expect(head?.hasAttribute("data-vex-desk-head")).toBe(true);
    expect(head?.classList.contains("vex-drag")).toBe(true);
    expect(head?.querySelector(".vex-running-head__start > [data-testid='desk-head']")).not.toBeNull();
    // The session's title is the desk's, not the chat's.
    expect(head?.querySelector("[data-vex-area='title-bar-title']")).toBeNull();
  });
});
