/**
 * SettingsScreen - the in-shell Settings page (docs/design/R3-MINIMAL.md
 * section 9.6; the reconfigure-wizard "Edit infrastructure" surface is
 * retired).
 *
 * Pins:
 *   - `shellRoute = { kind: "settings", section: null }` mounts the page
 *     through ShellScreens as a titled modal dialog ("Settings") with ONE nav:
 *     five groups (App, Security and wallets, The agent, Connections, Records), eight
 *     sections and Preferences (ONE Inference row; the separate Vex Inference row is gone), the
 *     page landing on Preferences,
 *   - status WORDS derive from envState (success / neutral / warning
 *     vocabulary - "Protected", "Both chains", "Jupiter missing", ...), each
 *     beside a fill swatch, Preferences has none,
 *   - clicking a nav row opens that section beside the nav (the selected row
 *     says so with `aria-current`), hosting the wizard step form in
 *     `flowMode="back-edit"`; the Preferences row returns,
 *   - a route `section` deep-links straight into a section (the welcome
 *     Portfolio "Add wallet" path); on Inference the route also names the
 *     provider choice to show, and every old way into the Vex Inference tab
 *     lands there with Vex Inference shown,
 *   - the route follows the section and the provider choice on screen, so a
 *     page opened from Settings (Fund) closes back to the same place,
 *   - a step form's save (`onAdvance`) returns to Preferences,
 *   - Superboard key and Lighter draw their own head (name, status word, lead),
 *   - per-chain private-key export lives ONLY in the Wallets section, gated on
 *     the chain actually existing,
 *   - Vex's sidebar is hidden by default on this page (a table page),
 *   - Escape closes back to `{ kind: "none" }`.
 *
 * The wizard step forms are mocked through the `features/wizard` public
 * gate - their behavior belongs to the wizard suites; this suite owns the
 * nav, routing, and status-word derivation.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { EnvState } from "@shared/schemas/onboarding.js";
import type { SuperboardKeyStatus } from "@shared/schemas/superboard-key.js";
import type { SettingsSection } from "../../../../stores/uiStore.js";

// Vitest 4 can expose Node's incomplete localStorage shim when the inherited
// NODE_OPTIONS contains --localstorage-file without a path. Give Zustand's
// persisted UI store the Storage contract this focused jsdom suite needs.
const localStorageState = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", {
  configurable: true,
  value: {
    getItem: (key: string) => localStorageState.get(key) ?? null,
    setItem: (key: string, value: string) => localStorageState.set(key, value),
    removeItem: (key: string) => localStorageState.delete(key),
    clear: () => localStorageState.clear(),
  },
});
const { useUiStore, selectVexOpen, vexPageClass } = await import("../../../../stores/uiStore.js");

// Sibling screens pull heavy registers; only the settings branch is under test.
vi.mock("../MemoryScreen.js", () => ({ MemoryScreen: () => null }));
vi.mock("../SessionsScreen.js", () => ({ SessionsScreen: () => null }));
vi.mock("../HowVexWorksScreen.js", () => ({ HowVexWorksScreen: () => null }));
vi.mock("../AssetsScreen.js", () => ({ AssetsScreen: () => null }));
vi.mock("../AgentScanScreen.js", () => ({ AgentScanScreen: () => null }));
vi.mock("../TokenHistoryScreen.js", () => ({ TokenHistoryScreen: () => null }));
// The funding page as a real page shell (Escape closes through the page
// trail) around a stub body: its own suite owns the body.
vi.mock("../../../vexCloud/funding/VexCloudFundingScreen.js", async () => {
  const { ShellScreen } = await import("../ShellScreen.js");
  return {
    VexCloudFundingScreen: ({ origin, onClose }: { readonly origin: null; readonly onClose: () => void }) => (
      <ShellScreen title="Vex Inference" origin={origin} onClose={onClose}>
        <p>Funding page (stub)</p>
      </ShellScreen>
    ),
  };
});

// The wizard public gate - step-form stubs expose exactly the contract the
// screen drives: flowMode + the save-returns-to-register wire (onAdvance).
type StepStubProps = {
  readonly flowMode: string;
  readonly onAdvance: (next: string) => void;
};
function stepStub(name: string) {
  return ({ flowMode, onAdvance }: StepStubProps) => (
    <div data-vex-step-stub={name} data-vex-step-flow={flowMode}>
      <button type="button" onClick={() => onAdvance("review")}>
        Save {name} (stub)
      </button>
    </div>
  );
}
/** The provider step stub also shows the choice it was asked for and reports a press. */
function ProviderStepStub({
  flowMode,
  onAdvance,
  requestedChoice,
  onChoiceChange,
}: StepStubProps & {
  readonly requestedChoice?: string | null;
  readonly onChoiceChange?: (choice: "vexcloud" | "openrouter") => void;
}) {
  return (
    <div data-vex-step-stub="provider" data-vex-step-flow={flowMode} data-vex-requested-choice={requestedChoice ?? "active"}>
      <button type="button" onClick={() => onAdvance("review")}>
        Save provider (stub)
      </button>
      <button type="button" onClick={() => onChoiceChange?.("vexcloud")}>
        Choose Vex Inference (stub)
      </button>
    </div>
  );
}
/** The Models page stub shows the side it was asked for and reports a side change. */
function ModelsSectionStub({
  requested,
  onSideChange,
}: {
  readonly requested: string | null;
  readonly onSideChange?: (provider: "vexcloud" | "openrouter") => void;
}) {
  return (
    <div data-vex-models-stub="" data-vex-requested-choice={requested ?? "active"}>
      <p>Models (stub)</p>
      <button type="button" onClick={() => onSideChange?.("vexcloud")}>
        Choose Vex Inference (stub)
      </button>
    </div>
  );
}
vi.mock("../../../models/ModelsSection.js", () => ({ ModelsSection: ModelsSectionStub }));

vi.mock("../../../wizard/index.js", () => ({
  KeystoreStep: stepStub("keystore"),
  WalletsStep: stepStub("wallets"),
  ApiKeysStep: stepStub("apiKeys"),
  EmbeddingStep: stepStub("embedding"),
  AgentCoreStep: stepStub("agentCore"),
  ProviderStep: ProviderStepStub,
}));

vi.mock("../../../wallets/WalletRemovalSection.js", () => ({ WalletRemovalSection: () => <div>Remove a wallet</div> }));

// The export modal is a high-risk surface with its own suites - a stub
// exposing the chain prop pins the wiring without the crypto flow.
const exportModalSpy = vi.hoisted(() => vi.fn());
vi.mock("../../../wallets/ExportPrivateKeyModal.js", () => ({
  ExportPrivateKeyModal: ({
    chain,
    onClose,
  }: {
    readonly chain: string;
    readonly onClose: () => void;
  }) => {
    exportModalSpy(chain);
    return (
      <div data-vex-export-modal={chain}>
        <button type="button" onClick={onClose}>
          Close export (stub)
        </button>
      </div>
    );
  },
}));

const mockUseEnvState = vi.hoisted(() => vi.fn());
const mockGetChainEndpoints = vi.hoisted(() => vi.fn());
vi.mock("../../../../lib/api/chain-endpoints.js", () => ({
  getChainEndpoints: mockGetChainEndpoints,
  setChainEndpoints: vi.fn(),
}));
vi.mock("../../../../lib/api/onboarding.js", () => ({
  useEnvState: mockUseEnvState,
}));
const mockUseWizardState = vi.hoisted(() => vi.fn());
vi.mock("../../../../lib/api/wizard.js", () => ({
  useWizardState: mockUseWizardState,
}));
const mockUseSuperboardKey = vi.hoisted(() => vi.fn());
vi.mock("../../../../lib/api/superboard-key.js", () => ({
  useSuperboardKey: mockUseSuperboardKey,
  useGenerateSuperboardKey: () => ({ mutate: () => undefined, isPending: false }),
  useRotateSuperboardKey: () => ({ mutate: () => undefined, isPending: false }),
}));
// Spending's status word reads the live limits; the section has its own suite
// (features/spend/__tests__/SpendingSection.test.tsx).
vi.mock("../../../../lib/api/spend-limits.js", async () => {
  const { STUB_SPEND_LIMITS } = await import("../../../../test/spend-limits-stub.js");
  return { useSpendLimits: () => ({ data: { ok: true, data: STUB_SPEND_LIMITS } }) };
});
vi.mock("../../../../lib/api/user-mcp.js", () => ({
  useUserMcpList: () => ({ data: undefined }),
}));
vi.mock("../SettingsScreen/UserMcpSection.js", () => ({ UserMcpSection: () => <div>Tools (MCP) body</div> }));
vi.mock("../SettingsScreen/password/SettingsPasswordRow.js", () => ({
  SettingsPasswordRow: () => <div data-vex-settings-password-stub="">Password row (stub)</div>,
}));
vi.mock("../SettingsScreen/password/SettingsRecoveryRow.js", () => ({
  SettingsRecoveryRow: () => <div data-vex-settings-recovery-stub="">Recovery row (stub)</div>,
}));
const profileState = vi.hoisted(() => ({
  data: { ok: true, data: { displayName: "Kuba", instructionsMd: null, workDescription: null } } as unknown,
}));
vi.mock("../../../../lib/api/user-profile.js", () => ({
  useUserProfile: () => ({ data: profileState.data }),
  useSetUserProfile: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("../SettingsScreen/ProfileSection.js", () => ({ ProfileSection: () => <div>Profile body (stub)</div> }));
vi.mock("../../../../lib/api/lighter-points.js", () => ({
  useLighterPoints: () => ({
    state: { kind: "ready", result: { rows: [], walletCount: 0 } },
    refreshing: false,
    refresh: () => undefined,
  }),
}));
// The runtime mode decides whether the native-only Local runtime row is
// listed; the section itself has its own suite (LocalRuntimeSection.test.tsx).
const runtimeMode = vi.hoisted(() => ({ native: false }));
vi.mock("../../../../lib/api/cloud-link.js", () => ({
  useCloudLink: () => ({ status: "none", problem: null }),
  useCloudLinkStep: () => ({ mutate: () => undefined, isPending: false }),
}));
vi.mock("../../../../lib/api/system.js", () => ({
  useIsNativeRuntime: () => runtimeMode.native,
}));
vi.mock("../../../runtime/bootstrap/useNativeRuntimeStatus.js", () => ({
  useNativeRuntimeStatus: () => ({ status: { seq: 3, phase: "ready" }, retry: () => undefined }),
}));
vi.mock("../SettingsScreen/LocalRuntimeSection.js", () => ({
  LocalRuntimeSection: () => <div data-vex-local-runtime-stub="">Local runtime (stub)</div>,
}));

const { ShellScreens } = await import("../ShellScreens.js");

const ORIGIN = { x: 12, y: 640, width: 320, height: 40 };

function envFixture(overrides?: Partial<EnvState>): EnvState {
  return {
    hasKeystorePassword: true,
    hasJupiterApiKey: true,
    apiKeys: {
      jupiterConfigured: true,
      tavilyConfigured: true,
      rettiwtConfigured: false,
      relayConfigured: false,
    },
    secrets: { vaultConfigured: true, unlocked: true },
    embeddings: {
      configured: true,
      reachable: true,
      baseUrlRedacted: "http://127.0.0.1:27134",
      allFieldsConfigured: true,
      dbReachable: true,
    },
    walletStatus: { evm: "present", solana: "present" },
    walletAddresses: { evm: "0xabc", solana: "sol1" },
    provider: {
      configured: true,
      name: "openrouter",
      modelLabel: "gpt",
      endpointTag: null,
    },
    setupCompleteFlag: true,
    ...overrides,
  };
}

function setEnv(env: EnvState): void {
  mockUseEnvState.mockReturnValue({
    isLoading: false,
    isError: false,
    data: { ok: true, data: env },
  });
}

function openSettings(
  section: SettingsSection | null = null,
): void {
  act(() => {
    useUiStore.setState({
      shellRoute: { kind: "settings", origin: ORIGIN, section },
    });
  });
}

beforeEach(() => {
  mockGetChainEndpoints.mockReset();
  mockGetChainEndpoints.mockResolvedValue({
    ok: true,
    data: { chainId: 4663, rpcUrl: null, blockscoutBaseUrl: null },
  });
  setEnv(envFixture());
  mockUseSuperboardKey.mockReturnValue({
    isLoading: false,
    isFetching: false,
    data: {
      ok: true,
      data: {
        kind: "registered",
        shareToken: "A".repeat(43),
        rotation: { kind: "available" },
        rotatedAt: null,
      },
    },
  });
  mockUseWizardState.mockReturnValue({
    isLoading: false,
    isError: false,
    data: {
      ok: true,
      data: {
        currentStepId: "review",
        completedSteps: ["keystore", "wallets", "apiKeys", "embedding", "agentCore", "provider"],
        completed: true,
      },
    },
  });
  exportModalSpy.mockClear();
  runtimeMode.native = false;
  useUiStore.setState({ shellRoute: { kind: "none" } });
});

afterEach(() => {
  cleanup();
  useUiStore.setState({ shellRoute: { kind: "none" } });
});

/** The nav row of one section. */
function navRow(id: string): HTMLElement {
  const row = document.querySelector(`[data-vex-settings-row="${id}"]`);
  if (!(row instanceof HTMLElement)) throw new Error(`nav row ${id} missing`);
  return row;
}

describe("SettingsScreen", () => {
  it("mounts through ShellScreens as the Settings dialog with one nav of five groups and healthy status words", async () => {
    render(<ShellScreens />);
    openSettings();

    await screen.findByRole("region", { name: "Settings" });
    const nav = screen.getByRole("navigation", { name: "Settings sections" });
    expect(nav.hasAttribute("data-vex-settings-register")).toBe(true);
    expect(
      within(nav)
        .getAllByRole("group")
        .map((group) => group.firstElementChild?.textContent),
    ).toEqual(["App", "Security and wallets", "The agent", "Connections", "Records"]);
    for (const name of [
      "Preferences",
      "Vault",
      "Spending",
      "Wallets",
      "API keys",
      "Models",
      "Memory",
      "Tuning",
      "Superboard key",
      "Lighter",
    ]) {
      expect(within(nav).getByRole("button", { name: new RegExp(name) })).not.toBeNull();
    }
    // Status = a fill and a WORD from envState (never a dot, never a hue).
    expect(within(navRow("vault")).getByText("Protected")).not.toBeNull();
    expect(within(navRow("spending")).getByText("$100 / $500")).not.toBeNull();
    expect(within(navRow("wallets")).getByText("Both chains")).not.toBeNull();
    expect(within(navRow("apiKeys")).getByText("Configured")).not.toBeNull();
    expect(within(navRow("superboardKey")).getByText("Linked")).not.toBeNull();
    // The Models row's word is the side chats run on.
    expect(within(navRow("inference")).getByText("Own key")).not.toBeNull();
    expect(within(nav).getAllByRole("button", { name: /^Models/ })).toHaveLength(1);
    expect(within(nav).queryByRole("button", { name: /^Vex Inference/ })).toBeNull();
    expect(within(navRow("memory")).getByText("Reachable")).not.toBeNull();
    expect(within(navRow("tuning")).getByText("Saved")).not.toBeNull();
    expect(within(navRow("profile")).getByText("Set")).not.toBeNull();
    expect(within(navRow("lighterPoints")).getByText("Open")).not.toBeNull();
    const rows = Array.from(document.querySelectorAll("[data-vex-settings-row]"));
    expect(rows.map((row) => row.getAttribute("data-vex-settings-row"))).toEqual([
      "preferences",
      "vault",
      "spending",
      "wallets",
      "apiKeys",
      "profile",
      "inference",
      "memory",
      "tuning",
      "cloudLink",
      "superboardKey",
      "userMcp",
      "lighterPoints",
      "auditLog",
    ]);
    // No numerals: a line icon per row (decorative), and a fill swatch beside
    // every status word except Preferences and the audit log, which have none.
    rows.forEach((row) => {
      expect(row.querySelector(".vex-reg__num")).toBeNull();
      expect(row.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
      const swatch = row.querySelector(".vex-set__word .vex-swatch");
      if (["preferences", "auditLog"].includes(row.getAttribute("data-vex-settings-row") ?? "")) {
        expect(swatch).toBeNull();
        return;
      }
      expect(swatch?.getAttribute("aria-hidden")).toBe("true");
      expect(swatch?.getAttribute("data-s")).toMatch(/^(done|idle|warning)$/);
    });
    // The page lands on Preferences, its row selected; no chain read runs.
    expect(navRow("preferences").getAttribute("aria-current")).toBe("page");
    expect(document.querySelector("[data-vex-settings-preferences]")).not.toBeNull();
    expect(screen.getByRole("heading", { level: 2, name: "Preferences" })).not.toBeNull();
    expect(mockGetChainEndpoints).not.toHaveBeenCalled();
    // The page draws no back row and no second nav of its own.
    expect(document.querySelector("[data-vex-settings-back]")).toBeNull();
    expect(screen.queryByRole("switch", { name: /Lighter integration/i })).toBeNull();
  });

  it("opens chain endpoint overrides inside API keys without another nav row", async () => {
    render(<ShellScreens />);
    openSettings();

    fireEvent.click(await screen.findByRole("button", { name: /API keys/ }));
    await screen.findByText("Save apiKeys (stub)");
    expect(screen.getByRole("region", { name: "Chain endpoints" })).not.toBeNull();
    expect(screen.getByLabelText("EVM RPC URL")).not.toBeNull();
    expect(screen.getByLabelText("Blockscout base URL")).not.toBeNull();
    await waitFor(() => expect(mockGetChainEndpoints).toHaveBeenCalledWith(4663));
    expect(navRow("apiKeys").getAttribute("aria-current")).toBe("page");
    expect(navRow("preferences").getAttribute("aria-current")).toBeNull();

    fireEvent.click(navRow("preferences"));
    await waitFor(() =>
      expect(document.querySelector("[data-vex-settings-preferences]")).not.toBeNull(),
    );
    expect(document.querySelectorAll("[data-vex-settings-row]")).toHaveLength(14);
    expect(screen.queryByRole("region", { name: "Chain endpoints" })).toBeNull();
  });

  it("deep-links API keys into its chain endpoint overrides", async () => {
    render(<ShellScreens />);
    openSettings("apiKeys");
    await screen.findByText("Save apiKeys (stub)");
    expect(screen.getByRole("region", { name: "Chain endpoints" })).not.toBeNull();
    expect(document.querySelector('[data-vex-settings-section="apiKeys"]')).not.toBeNull();
    expect(navRow("apiKeys").getAttribute("aria-current")).toBe("page");
    await waitFor(() => expect(mockGetChainEndpoints).toHaveBeenCalledWith(4663));
  });

  it.each([
    [{ kind: "not_ready" }, "Not ready", "warning"],
    [{ kind: "missing" }, "Not set", "warning"],
    [{ kind: "pending", shareToken: "A".repeat(43), attempt: { kind: "none" } }, "Linking", "idle"],
    [
      {
        kind: "pending",
        shareToken: "A".repeat(43),
        attempt: {
          kind: "failed",
          at: "2026-09-08T12:00:00.000Z",
          failure: { kind: "transport", reason: "timeout" },
          detail: "VexError: Request timed out after 15000ms",
          correlationId: "corr-1",
          durationMs: 15012,
        },
      },
      "Not linked",
      "warning",
    ],
    [{ kind: "registered", shareToken: "A".repeat(43), rotation: { kind: "available" }, rotatedAt: null }, "Linked", "done"],
    [{ kind: "registered", shareToken: "A".repeat(43), rotation: { kind: "unavailable", reason: "server" }, rotatedAt: null }, "Linked", "done"],
    [{ kind: "registered", shareToken: "A".repeat(43), rotation: { kind: "pending", attempt: { kind: "none" } }, rotatedAt: null }, "Rotating", "idle"],
    [null, "-", "idle"],
  ] satisfies ReadonlyArray<readonly [SuperboardKeyStatus | null, string, string]>)(
    "keeps the Superboard status %j independent of the Lighter entry",
    async (status, word, tone) => {
      mockUseSuperboardKey.mockReturnValue({
        data: status === null ? undefined : { ok: true, data: status },
      });
      render(<ShellScreens />);
      openSettings();
      await screen.findByRole("region", { name: "Settings" });
      // Status is a fill, not a hue: the swatch beside the word carries the tone.
      expect(
        within(navRow("superboardKey")).getByText(word).querySelector(".vex-swatch")?.getAttribute("data-s"),
      ).toBe(tone);
      expect(
        within(navRow("lighterPoints")).getByText("Open").querySelector(".vex-swatch")?.getAttribute("data-s"),
      ).toBe("idle");
    },
  );

  it.each([
    ["superboardKey", "Superboard key", "Linked", "[data-vex-superboard-key]", "[data-vex-lighter-points]"],
    ["lighterPoints", "Lighter", "Open", "[data-vex-lighter-points]", "[data-vex-superboard-key]"],
  ] satisfies ReadonlyArray<readonly [SettingsSection, string, string, string, string]>)(
    "opens %s from its row under its own head and returns to Preferences",
    async (section, name, word, active, inactive) => {
      const { container } = render(<ShellScreens />);
      openSettings();
      fireEvent.click(await screen.findByRole("button", { name: new RegExp(name) }));
      await waitFor(() => expect(container.querySelector(active)).not.toBeNull());
      expect(container.querySelector(inactive)).toBeNull();
      expect(container.querySelector("[data-vex-step-stub]")).toBeNull();
      expect(container.querySelector("[data-vex-settings-export]")).toBeNull();
      // The section's head (Cloud's built PageHeader as the plate): the name
      // its visible h2 in the title's type, then the lead row: its status word
      // beside a swatch, the lead.
      const head = container.querySelector("[data-vex-settings-head]");
      expect(head?.querySelector("h2")?.textContent).toBe(name);
      expect(head?.querySelector("h2")?.classList.contains("sr-only")).toBe(false);
      expect(head?.querySelector("h2")?.classList.contains("vex-set__title")).toBe(true);
      const status = head?.querySelector("p [data-vex-settings-head-status]");
      expect(status?.textContent).toBe(word);
      expect(status?.querySelector(".vex-swatch")).not.toBeNull();
      expect(head?.querySelector("[data-vex-settings-head-lead]")?.textContent).toBe(
        section === "superboardKey"
          ? "One code, generated once. Paste it in Superboard."
          : "Robinhood Chain points, and the trading setup the agent reads: capital share and leverage per market",
      );
      fireEvent.click(navRow("preferences"));
      await waitFor(() => expect(container.querySelector(active)).toBeNull());
      expect(container.querySelector("[data-vex-settings-preferences]")).not.toBeNull();
    },
  );

  it.each([
    ["superboardKey", "[data-vex-superboard-key]"],
    ["lighterPoints", "[data-vex-lighter-points]"],
  ] satisfies ReadonlyArray<readonly [SettingsSection, string]>)(
    "deep-links directly to %s",
    async (section, selector) => {
      const { container } = render(<ShellScreens />);
      openSettings(section);
      await screen.findByRole("region", { name: "Settings" });
      expect(container.querySelector(selector)).not.toBeNull();
      expect(container.querySelector("[data-vex-settings-preferences]")).toBeNull();
      expect(navRow(section).getAttribute("aria-current")).toBe("page");
    },
  );

  it("speaks the warning vocabulary when envState is degraded", async () => {
    setEnv(
      envFixture({
        hasKeystorePassword: false,
        apiKeys: {
          jupiterConfigured: false,
          tavilyConfigured: false,
          rettiwtConfigured: false,
          relayConfigured: false,
        },
        walletStatus: { evm: "present", solana: "missing" },
        provider: {
          configured: false,
          name: null,
          modelLabel: null,
          endpointTag: null,
        },
        embeddings: {
          configured: false,
          reachable: false,
          baseUrlRedacted: null,
          allFieldsConfigured: false,
          dbReachable: null,
        },
      }),
    );
    render(<ShellScreens />);
    openSettings();

    await screen.findByRole("region", { name: "Settings" });
    // vault "Not set" (warning) + model "Not set" (warning) render twice.
    expect(screen.getAllByText("Not set").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("EVM only")).not.toBeNull();
    expect(screen.getByText("Jupiter missing")).not.toBeNull();
  });

  it("a row click opens the section hosting the step form in back-edit mode; Preferences returns", async () => {
    render(<ShellScreens />);
    openSettings();

    fireEvent.click(await screen.findByRole("button", { name: /Vault/ }));

    const stub = await screen.findByText("Save keystore (stub)");
    expect(
      stub.closest("[data-vex-step-stub]")?.getAttribute("data-vex-step-flow"),
    ).toBe("back-edit");
    expect(navRow("vault").getAttribute("aria-current")).toBe("page");
    // The nav stays: the way between sections is never behind a back row.
    expect(within(navRow("vault")).getByText("Protected")).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Preferences/ }));
    await waitFor(() => expect(screen.queryByText("Save keystore (stub)")).toBeNull());
    expect(document.querySelector("[data-vex-settings-preferences]")).not.toBeNull();
  });

  it("a step form's save returns to Preferences", async () => {
    render(<ShellScreens />);
    openSettings("tuning");

    fireEvent.click(await screen.findByText("Save agentCore (stub)"));
    await waitFor(() => expect(screen.queryByText("Save agentCore (stub)")).toBeNull());
    expect(document.querySelector("[data-vex-settings-preferences]")).not.toBeNull();
    expect(navRow("preferences").getAttribute("aria-current")).toBe("page");
  });

  it("a route section deep-links straight into the Wallets section with export gated per chain", async () => {
    setEnv(envFixture({ walletStatus: { evm: "present", solana: "missing" } }));
    render(<ShellScreens />);
    openSettings("wallets");

    await screen.findByText("Save wallets (stub)");
    const evm = screen.getByRole("button", { name: "Export EVM key" }) as HTMLButtonElement;
    const solana = screen.getByRole("button", { name: "Export Solana key" }) as HTMLButtonElement;
    expect(evm.disabled).toBe(false);
    expect(solana.disabled).toBe(true);

    fireEvent.click(evm);
    expect(exportModalSpy).toHaveBeenCalledWith("evm");
    fireEvent.click(screen.getByRole("button", { name: "Close export (stub)" }));
    expect(screen.queryByText("Close export (stub)")).toBeNull();
  });

  it("the Vault section carries the Lock Vex row under its step form, and no other section does", async () => {
    render(<ShellScreens />);
    openSettings("vault");
    await screen.findByText("Save keystore (stub)");
    const row = document.querySelector("[data-vex-settings-lock]");
    expect(row).not.toBeNull();
    expect(within(row as HTMLElement).getByRole("button", { name: "Lock Vex" })).not.toBeNull();
    // Password (Change password), then Recovery code, then Lock Vex (Touch ID
    // sits between them only where the machine offers it).
    const password = document.querySelector("[data-vex-settings-password-stub]");
    const recovery = document.querySelector("[data-vex-settings-recovery-stub]");
    expect(password?.nextElementSibling).toBe(recovery);
    expect(recovery?.nextElementSibling).toBe(row);

    fireEvent.click(screen.getByRole("button", { name: /API keys/ }));
    await screen.findByText("Save apiKeys (stub)");
    expect(document.querySelector("[data-vex-settings-lock]")).toBeNull();
    expect(document.querySelector("[data-vex-settings-password-stub]")).toBeNull();
    expect(document.querySelector("[data-vex-settings-recovery-stub]")).toBeNull();
  });

  it("keeps export OUT of every non-Wallets section", async () => {
    render(<ShellScreens />);
    openSettings("vault");
    await screen.findByText("Save keystore (stub)");
    expect(screen.queryByRole("button", { name: /Export/ })).toBeNull();
  });

  it("hides Vex's sidebar by default on the page, and the nav needs no Vex", async () => {
    render(<ShellScreens />);
    openSettings();
    await screen.findByRole("region", { name: "Settings" });
    const state = useUiStore.getState();
    expect(vexPageClass(state)).toBe("pages");
    // The store default for the table pages: closed, whatever chats do.
    expect(state.vexOpenPages).toBe(false);
    expect(selectVexOpen(state)).toBe(false);
  });

  it("Escape closes back to { kind: 'none' }", async () => {
    render(<ShellScreens />);
    openSettings();
    await screen.findByRole("region", { name: "Settings" });

    fireEvent.keyDown(window, { key: "Escape" });
    expect(useUiStore.getState().shellRoute).toEqual({ kind: "none" });
  });

  it("lists Local runtime under The agent, with the runtime's live word, only on the native runtime", async () => {
    runtimeMode.native = true;
    render(<ShellScreens />);
    openSettings();
    await screen.findByRole("region", { name: "Settings" });
    const rows = Array.from(document.querySelectorAll("[data-vex-settings-row]"));
    expect(rows.map((row) => row.getAttribute("data-vex-settings-row"))).toEqual([
      "preferences", "vault", "spending", "wallets", "apiKeys", "profile", "inference", "memory", "tuning", "localRuntime",
      "cloudLink", "superboardKey", "userMcp", "lighterPoints", "auditLog",
    ]);
    const localRuntime = rows.find(
      (row) => row.getAttribute("data-vex-settings-row") === "localRuntime",
    ) as HTMLElement;
    expect(within(localRuntime).getByText("Local runtime")).not.toBeNull();
    expect(within(localRuntime).getByText("Running")).not.toBeNull();

    fireEvent.click(localRuntime);
    await screen.findByText("Local runtime (stub)");
    expect(document.querySelector('[data-vex-settings-section="localRuntime"]')).not.toBeNull();
  });

  it("never opens the Local runtime section off the native runtime, even deep-linked", async () => {
    render(<ShellScreens />);
    openSettings("localRuntime");
    await screen.findByRole("region", { name: "Settings" });
    expect(screen.queryByText("Local runtime (stub)")).toBeNull();
    // Preferences and the twelve sections every runtime lists.
    expect(document.querySelectorAll("[data-vex-settings-row]")).toHaveLength(14);
    expect(document.querySelector('[data-vex-settings-row="localRuntime"]')).toBeNull();
  });
});

describe("SettingsScreen - one Models page", () => {
  function requestedChoice(): string | null {
    return document.querySelector("[data-vex-models-stub]")?.getAttribute("data-vex-requested-choice") ?? null;
  }

  it("lands every Vex Inference entry on Models with Vex Inference shown", async () => {
    const { inferenceSettingsRoute } = await import("../../../../stores/uiStore/shell-route.js");
    render(<ShellScreens />);
    act(() => {
      useUiStore.getState().setShellRoute(inferenceSettingsRoute("vexcloud"));
    });
    await screen.findByRole("region", { name: "Settings" });
    expect(document.querySelector('[data-vex-settings-section="inference"]')).not.toBeNull();
    expect(navRow("inference").getAttribute("aria-current")).toBe("page");
    expect(requestedChoice()).toBe("vexcloud");
  });

  it("opens Models on the side chats run on when no side is named", async () => {
    render(<ShellScreens />);
    openSettings("inference");
    await screen.findByText("Models (stub)");
    expect(requestedChoice()).toBe("active");
  });

  it("closes a page opened from the Vex Inference choice back to that choice (Fund's way back)", async () => {
    render(<ShellScreens />);
    openSettings();
    await screen.findByRole("region", { name: "Settings" });
    fireEvent.click(navRow("inference"));
    await screen.findByText("Models (stub)");
    // The route follows the section, replacing in place.
    expect(useUiStore.getState().shellRoute).toMatchObject({ kind: "settings", section: "inference", inferenceProvider: null });

    // OpenRouter is active; the operator looks at the Vex Inference account.
    fireEvent.click(screen.getByRole("button", { name: "Choose Vex Inference (stub)" }));
    expect(useUiStore.getState().shellRoute).toMatchObject({ kind: "settings", section: "inference", inferenceProvider: "vexcloud" });

    // Fund opens the funding page; Escape returns to the same section and choice.
    act(() => {
      useUiStore.getState().setShellRoute({ kind: "vexCloudFunding", origin: null });
    });
    await screen.findByText("Funding page (stub)");
    fireEvent.keyDown(window, { key: "Escape" });
    await screen.findByText("Models (stub)");
    expect(useUiStore.getState().shellRoute).toMatchObject({ kind: "settings", section: "inference", inferenceProvider: "vexcloud" });
    expect(requestedChoice()).toBe("vexcloud");
  });
});

describe("SettingsScreen - Profile", () => {
  it("lists Profile first under The agent and opens it with its own head and word", async () => {
    render(<ShellScreens />);
    openSettings();
    await screen.findByRole("region", { name: "Settings" });
    const agentGroup = screen
      .getAllByRole("group")
      .find((group) => group.firstElementChild?.textContent === "The agent");
    expect(
      Array.from(agentGroup?.querySelectorAll("[data-vex-settings-row]") ?? []).map((row) =>
        row.getAttribute("data-vex-settings-row"),
      )[0],
    ).toBe("profile");

    fireEvent.click(navRow("profile"));
    await screen.findByText("Profile body (stub)");
    const section = document.querySelector('[data-vex-settings-section="profile"]');
    expect(section).not.toBeNull();
    expect(section?.querySelector("[data-vex-settings-head-status]")?.textContent).toBe("Set");
    expect(navRow("profile").getAttribute("aria-current")).toBe("page");
  });

  it("says Not set when the user has no name and no zone", async () => {
    profileState.data = { ok: true, data: { displayName: null, instructionsMd: null, workDescription: null } };
    try {
      render(<ShellScreens />);
      openSettings();
      await screen.findByRole("region", { name: "Settings" });
      expect(within(navRow("profile")).getByText("Not set")).not.toBeNull();
    } finally {
      profileState.data = { ok: true, data: { displayName: "Kuba", instructionsMd: null, workDescription: null } };
    }
  });
});
