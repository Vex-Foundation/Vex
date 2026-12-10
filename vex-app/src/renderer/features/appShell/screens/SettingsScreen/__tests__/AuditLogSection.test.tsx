/**
 * Settings > Records > Audit log: the rows read newest first with their time,
 * sentence and actor line; the Show filter reads one group; the empty state
 * says so; a failed first read offers Retry, never the empty state; "Show
 * older" reads the next page.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Result } from "@shared/ipc/result.js";
import type { AuditLogItem, AuditLogPage, ListAuditLogInput } from "@shared/schemas/audit-log.js";

const listMock = vi.fn<(input: ListAuditLogInput) => Promise<Result<AuditLogPage>>>();

function item(seq: number, patch: Partial<AuditLogItem> = {}): AuditLogItem {
  return {
    id: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
    seq,
    entityType: "wallet",
    action: "created",
    fromState: null,
    toState: null,
    actorType: "user",
    actorService: null,
    details: { chain: "evm" },
    at: "2026-12-09T10:00:00.000Z",
    ...patch,
  };
}

const FAILED: Result<AuditLogPage> = {
  ok: false,
  error: {
    code: "internal.unexpected",
    domain: "auditLog",
    message: "Could not load the audit log.",
    retryable: true,
    userActionable: false,
    redacted: true,
    correlationId: "00000000-0000-4000-8000-0000000000aa",
  },
};

beforeEach(() => {
  listMock.mockReset();
  Object.defineProperty(window, "vex", { configurable: true, value: { auditLog: { list: listMock } } });
});

afterEach(() => {
  cleanup();
});

const { AuditLogSection } = await import("../AuditLogSection.js");

function renderSection(): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <AuditLogSection />
    </QueryClientProvider>,
  );
}

describe("AuditLogSection", () => {
  it("draws the head and one row per event: the time, the sentence and who did it", async () => {
    listMock.mockResolvedValue({
      ok: true,
      data: {
        items: [
          item(2, {
            entityType: "exchange_key",
            action: "verified",
            fromState: "unverified",
            toState: "verified",
            actorType: "agent",
            details: { venue: "lighter", network: "core" },
          }),
          item(1),
        ],
        next: null,
      },
    });
    renderSection();
    expect(screen.getByRole("heading", { level: 2, name: "Audit log" })).not.toBeNull();
    const list = await screen.findByRole("list", { name: "Audit log" });
    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    const first = rows[0];
    if (first === undefined) throw new Error("no first row");
    expect(within(first).getByText("Exchange key verified (unverified → verified)")).not.toBeNull();
    expect(within(first).getByText("Vex · Lighter mainnet · lighter")).not.toBeNull();
    expect(first.querySelector("time")?.getAttribute("dateTime")).toBe("2026-12-09T10:00:00.000Z");
    expect(listMock).toHaveBeenCalledWith({ group: null, before: null });
    expect(screen.queryByRole("button", { name: "Show older" })).toBeNull();
  });

  it("says nothing is here yet when the log is empty", async () => {
    listMock.mockResolvedValue({ ok: true, data: { items: [], next: null } });
    renderSection();
    expect(await screen.findByText("Nothing here yet.")).not.toBeNull();
  });

  it("offers Retry when the first read fails, and reads again on it", async () => {
    listMock.mockResolvedValueOnce(FAILED);
    renderSection();
    expect(await screen.findByText("Could not load the audit log.")).not.toBeNull();
    expect(screen.queryByText("Nothing here yet.")).toBeNull();
    listMock.mockResolvedValue({ ok: true, data: { items: [item(1)], next: null } });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Wallet created")).not.toBeNull();
  });

  it("reads one group from the Show filter", async () => {
    listMock.mockResolvedValue({ ok: true, data: { items: [item(1)], next: null } });
    renderSection();
    await screen.findByText("Wallet created");
    listMock.mockResolvedValue({ ok: true, data: { items: [], next: null } });
    fireEvent.click(screen.getByRole("combobox", { name: "Show" }));
    fireEvent.click(screen.getByRole("option", { name: "Approvals" }));
    await waitFor(() => expect(listMock).toHaveBeenLastCalledWith({ group: "approvals", before: null }));
    expect(await screen.findByText("No activity of this kind yet.")).not.toBeNull();
  });

  it("reads the older page with Show older, and keeps the rows when it fails", async () => {
    listMock.mockResolvedValueOnce({ ok: true, data: { items: [item(9)], next: 9 } });
    renderSection();
    await screen.findByText("Wallet created");
    listMock.mockResolvedValueOnce(FAILED);
    fireEvent.click(screen.getByRole("button", { name: "Show older" }));
    expect(await screen.findByText("Could not load older entries.")).not.toBeNull();
    expect(listMock).toHaveBeenLastCalledWith({ group: null, before: 9 });
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    listMock.mockResolvedValueOnce({ ok: true, data: { items: [item(3, { action: "removed" })], next: null } });
    fireEvent.click(screen.getByRole("button", { name: "Show older" }));
    expect(await screen.findByText("Wallet removed")).not.toBeNull();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Show older" })).toBeNull();
  });
});
