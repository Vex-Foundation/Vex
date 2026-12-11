/**
 * vex.auditLog.list: waits for the engine database, reads one page through
 * the engine repo, keeps each row's entity id in main, and maps a failure to
 * reach the database to `internal.unexpected` in the `auditLog` domain. The
 * Show filter's groups are the engine's groups, so a new group cannot ship on
 * one side only.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";
import { AUDIT_LOG_GROUPS } from "@shared/schemas/audit-log.js";
import { AUDIT_GROUPS } from "@vex-agent/db/repos/audit-events/catalogue.js";
import { createTestWebContents, createTrustedSender, type TestIpcEvent } from "./test-sender.js";

type Handler = (event: TestIpcEvent, raw: unknown) => Promise<unknown>;
const handlers = vi.hoisted(() => new Map<string, Handler>());
const mocks = vi.hoisted(() => ({
  whenEngineDbReady: vi.fn(),
  listAuditEvents: vi.fn(),
}));

vi.mock("electron", () => ({
  ipcMain: {
    handle: (channel: string, handler: Handler) => handlers.set(channel, handler),
    removeHandler: (channel: string) => handlers.delete(channel),
  },
  app: { isPackaged: true },
}));
vi.mock("../../logger/index.js", () => ({
  log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}));
vi.mock("../../database/engine-db-readiness.js", () => ({
  whenEngineDbReady: (...args: unknown[]) => mocks.whenEngineDbReady(...args),
}));
vi.mock("@vex-agent/db/repos/audit-events.js", () => ({
  listAuditEvents: (...args: unknown[]) => mocks.listAuditEvents(...args),
}));

const { registerAuditLogHandlers } = await import("../audit-log.js");
const { CH } = await import("@shared/ipc/channels.js");

const sender = createTrustedSender({ sender: createTestWebContents() });
const REQUEST_ID = "00000000-0000-4000-8000-000000000a01";

type CallResult = {
  readonly ok: boolean;
  readonly data?: unknown;
  readonly error?: { readonly code: string; readonly domain: string };
};

async function call(payload: unknown): Promise<CallResult> {
  const handler = handlers.get(CH.auditLog.list);
  if (handler === undefined) throw new Error("audit log handler not registered");
  return (await handler(sender, { requestId: REQUEST_ID, payload })) as CallResult;
}

const ROW = {
  id: "33333333-3333-4333-8333-333333333333",
  seq: 41,
  entityType: "exchange_key",
  entityId: "lighter:core:7:3",
  action: "verified",
  fromState: "unverified",
  toState: "verified",
  actorType: "agent" as const,
  actorService: null,
  details: { venue: "lighter", network: "core" },
  at: "2026-12-09T10:00:00.000Z",
};

beforeEach(() => {
  handlers.clear();
  mocks.whenEngineDbReady.mockReset().mockResolvedValue(undefined);
  mocks.listAuditEvents.mockReset().mockResolvedValue({ items: [ROW], next: 41 });
  registerAuditLogHandlers();
});

describe("vex:auditLog:list", () => {
  it("reads one page of a group and keeps the entity id in main", async () => {
    const result = await call({ group: "accounts", before: 90 });
    expect(mocks.listAuditEvents).toHaveBeenCalledWith({ group: "accounts", before: 90 });
    expect(result.ok).toBe(true);
    const { entityId: _entityId, ...shown } = ROW;
    expect(result.data).toEqual({ items: [shown], next: 41 });
  });

  it("reads all activity from the newest row", async () => {
    await call({ group: null, before: null });
    expect(mocks.listAuditEvents).toHaveBeenCalledWith({ group: null, before: null });
  });

  it("refuses a group the log does not have, before any read", async () => {
    const result = await call({ group: "orders", before: null });
    expect(result.ok).toBe(false);
    expect(mocks.listAuditEvents).not.toHaveBeenCalled();
  });

  it("maps a database failure to internal.unexpected in the auditLog domain", async () => {
    mocks.listAuditEvents.mockRejectedValue(new Error("connection refused"));
    const result = await call({ group: null, before: null });
    expect(result.ok).toBe(false);
    expect(result.error?.code).toBe("internal.unexpected");
    expect(result.error?.domain).toBe("auditLog");
  });
});

describe("the Show filter's groups", () => {
  it("are the engine's groups", () => {
    expect([...AUDIT_LOG_GROUPS].sort()).toEqual(Object.keys(AUDIT_GROUPS).sort());
  });
});
