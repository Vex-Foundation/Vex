/**
 * runtime.listWorking - the sessions with a turn running, as ids only (the
 * chats list's Working mark, docs/design/H3-DESKTOP.md section 1.4).
 *
 * The handler takes a strict empty object, answers `{ sessionIds }` and
 * nothing else of the lease, and passes a database failure through as the
 * runtime's own typed error. The row filter keeps a non-UUID id from failing
 * the whole read.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { CH } from "@shared/ipc/channels.js";
import { createTestWebContents, createTrustedSender, type TestIpcEvent } from "../test-sender.js";

type Handler = (event: TestIpcEvent, raw: unknown) => Promise<unknown>;

const handlers = vi.hoisted(() => new Map<string, Handler>());
const mockListWorkingSessionIds = vi.hoisted(() => vi.fn());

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

vi.mock("../../../database/working-sessions-db.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../database/working-sessions-db.js")>();
  return {
    ...actual,
    listWorkingSessionIds: (...a: unknown[]) => mockListWorkingSessionIds(...a),
  };
});
vi.mock("../../../logger/index.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));

const { registerRuntimeListWorkingHandler } = await import("../../runtime/list-working.js");
const { workingSessionIdsOf } = await import("../../../database/working-sessions-db.js");

const A = "00000000-0000-4000-8000-00000000aaaa";
const B = "00000000-0000-4000-8000-00000000bbbb";
const trustedSender = createTrustedSender({ sender: createTestWebContents() });

interface ResultShape {
  readonly ok: boolean;
  readonly data?: unknown;
  readonly error?: { readonly code: string };
}

async function call(payload: unknown): Promise<ResultShape> {
  const handler = handlers.get(CH.runtime.listWorking);
  if (handler === undefined) throw new Error("No handler for runtime.listWorking");
  return (await handler(trustedSender, {
    requestId: "11111111-1111-4111-8111-111111111111",
    payload,
  })) as ResultShape;
}

beforeEach(() => {
  vi.clearAllMocks();
  handlers.clear();
  registerRuntimeListWorkingHandler();
});

describe("runtime.listWorking", () => {
  it("answers the working session ids and nothing else", async () => {
    mockListWorkingSessionIds.mockResolvedValueOnce({ ok: true, data: [A, B] });
    const result = await call({});
    expect(result).toEqual({ ok: true, data: { sessionIds: [A, B] } });
  });

  it("answers an empty list when no turn runs", async () => {
    mockListWorkingSessionIds.mockResolvedValueOnce({ ok: true, data: [] });
    expect(await call({})).toEqual({ ok: true, data: { sessionIds: [] } });
  });

  it("refuses a payload with any field", async () => {
    const result = await call({ sessionId: A });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("validation.invalid_input");
    expect(mockListWorkingSessionIds).not.toHaveBeenCalled();
  });

  it("passes the database's typed failure through", async () => {
    mockListWorkingSessionIds.mockResolvedValueOnce({
      ok: false,
      error: {
        code: "internal.unexpected",
        domain: "runtime",
        message: "Unable to load runtime state.",
        retryable: true,
        userActionable: false,
        redacted: true,
        correlationId: "11111111-1111-4111-8111-111111111111",
      },
    });
    const result = await call({});
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("internal.unexpected");
  });
});

describe("workingSessionIdsOf", () => {
  it("keeps UUID session ids in order and skips anything else", () => {
    expect(
      workingSessionIdsOf([{ session_id: B }, { session_id: "not-a-session" }, { session_id: 7 }, { session_id: A }]),
    ).toEqual([B, A]);
  });
});
