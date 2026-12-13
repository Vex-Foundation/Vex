/**
 * The welcome's model pick at `sessions.create` (H3-DESKTOP.md section 1.8):
 * an agent create carrying the pick takes the same check `chat.submit` gives
 * a pick, BEFORE the session is written. A refused pick creates nothing and
 * answers with the check's own words; a mission create cannot carry one.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { createTestWebContents, createTrustedSender, type TestIpcEvent } from "../../__tests__/test-sender.js";
import type { SessionListItem } from "@shared/schemas/sessions.js";
import type { SessionModelPick } from "@shared/schemas/models.js";
import type { VexError } from "@shared/ipc/result/types.js";

type Handler = (event: TestIpcEvent, raw: unknown) => Promise<unknown>;

const handlers = vi.hoisted(() => new Map<string, Handler>());
const mocks = vi.hoisted(() => ({
  createSession: vi.fn(),
  checkModelPick: vi.fn(),
  normalizeChatPick: vi.fn((pick: unknown) => pick),
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, fn: Handler) => {
      handlers.set(channel, fn);
    },
    removeHandler: (channel: string) => {
      handlers.delete(channel);
    },
  },
  app: { isPackaged: true },
}));
vi.mock("../../../database/sessions-db.js", () => ({ createSession: mocks.createSession }));
vi.mock("../../chat/model-pick.js", () => ({ checkModelPick: mocks.checkModelPick }));
vi.mock("../../../models/chat-source.js", () => ({ normalizeChatPick: mocks.normalizeChatPick }));
vi.mock("../../../logger/index.js", () => ({ log: mocks.log }));
vi.mock("../../_wallet-refs.js", () => ({
  resolveWalletRef: () => null,
  deskWalletRef: (_workspace: unknown, selected: unknown) => selected,
  invalidWalletSelectionError: () => ({ code: "validation.invalid_input" }),
}));

const { registerSessionsCreateHandler } = await import("../create.js");
const { CH } = await import("@shared/ipc/channels.js");

const sender = createTrustedSender({ sender: createTestWebContents() });
const PICK: SessionModelPick = { provider: "openrouter", modelId: "openai/gpt-6.3-astra" };
const ROW: SessionListItem = {
  id: "a6bf4f85-e645-4df7-9bc5-70ec2eb0bd51",
  mode: "agent",
  permission: "restricted",
  title: "research",
  initialGoal: null,
  startedAt: "2026-12-12T00:00:00.000Z",
  endedAt: null,
  missionStatus: null,
  pinnedAt: null,
};
const REFUSED: VexError = {
  code: "validation.invalid_input",
  domain: "chat",
  message: "OpenRouter does not offer openai/gpt-6.3-astra. Pick another model, then send.",
  retryable: false,
  userActionable: true,
  redacted: true,
  correlationId: "r1",
};

function handler(): Handler {
  const fn = handlers.get(CH.sessions.create);
  if (fn === undefined) throw new Error("sessions.create is not registered");
  return fn;
}

async function create(payload: Record<string, unknown>): Promise<unknown> {
  return handler()(sender, { requestId: "r1", payload });
}

beforeEach(() => {
  handlers.clear();
  vi.clearAllMocks();
  mocks.createSession.mockResolvedValue({ ok: true, data: ROW });
  mocks.checkModelPick.mockResolvedValue(null);
  registerSessionsCreateHandler();
});

describe("sessions.create with the welcome's model pick", () => {
  it("checks the pick, then writes the chat", async () => {
    const result = await create({ mode: "agent", name: "research", permission: "restricted", model: PICK });
    expect(result).toMatchObject({ ok: true, data: { id: ROW.id } });
    expect(mocks.normalizeChatPick).toHaveBeenCalledWith(PICK);
    expect(mocks.checkModelPick).toHaveBeenCalledWith(PICK, "r1", expect.any(AbortSignal));
    expect(mocks.checkModelPick.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.createSession.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("a refused pick writes nothing and answers in the check's own words", async () => {
    mocks.checkModelPick.mockResolvedValue(REFUSED);
    const result = await create({ mode: "agent", name: "research", permission: "restricted", model: PICK });
    expect(result).toMatchObject({ ok: false, error: { message: REFUSED.message } });
    expect(mocks.createSession).not.toHaveBeenCalled();
  });

  it("a create without a pick is not checked", async () => {
    await create({ mode: "agent", name: "research", permission: "restricted" });
    expect(mocks.checkModelPick).not.toHaveBeenCalled();
    expect(mocks.createSession).toHaveBeenCalledTimes(1);
  });

  it("a mission create cannot carry a pick: refused at the schema, nothing written", async () => {
    const result = await create({ mode: "mission", name: "grow", permission: "restricted", model: PICK });
    expect(result).toMatchObject({ ok: false });
    expect(mocks.checkModelPick).not.toHaveBeenCalled();
    expect(mocks.createSession).not.toHaveBeenCalled();
  });
});
