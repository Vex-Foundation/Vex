import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import {
  parseBlockscoutAddressTransactions,
  transactionDirection,
} from "@tools/blockscout/transactions.js";

// The fixtures' owner address was sanitised to this literal (PROVENANCE.md).
const OWNER = "0xOWNER";

function fixture(name: string): unknown {
  const path = fileURLToPath(new URL(`../fixtures/blockscout/${name}`, import.meta.url));
  return JSON.parse(readFileSync(path, "utf8"));
}

function firstItem(): Record<string, unknown> {
  const page = fixture("address-transactions-page1.json");
  if (typeof page !== "object" || page === null || !("items" in page) || !Array.isArray(page.items)) {
    throw new Error("fixture shape");
  }
  const item: unknown = page.items[0];
  if (typeof item !== "object" || item === null) throw new Error("fixture item");
  return { ...item };
}

describe("parseBlockscoutAddressTransactions", () => {
  it("reads the Robinhood page-1 fixture: 50 transactions, newest first, with a next page", () => {
    const parsed = parseBlockscoutAddressTransactions(fixture("address-transactions-page1.json"));
    if (parsed.status !== "ok") throw new Error("expected ok");
    expect(parsed.items).toHaveLength(50);
    expect(parsed.hasMore).toBe(true);
    expect(parsed.items[0]).toEqual({
      hash: "0x4977f90355aafb39be7af9e6cbafb1867889726ba8c4321defb20f63330392f9",
      from: "0xowner",
      to: "0xe341f3da256c38356bce4afd456d7fa36e356e94",
      failed: false,
      timestamp: "2026-08-30T17:54:27.000000Z",
    });
    const directions = parsed.items.map((tx) => transactionDirection(tx, OWNER));
    expect(directions.filter((d) => d === "sent")).toHaveLength(45);
    expect(directions.filter((d) => d === "received")).toHaveLength(5);
  });

  it("reads the filter=to fixture: the last page, every one received", () => {
    const parsed = parseBlockscoutAddressTransactions(fixture("address-transactions-filter-to.json"));
    if (parsed.status !== "ok") throw new Error("expected ok");
    expect(parsed.items).toHaveLength(15);
    expect(parsed.hasMore).toBe(false);
    expect(new Set(parsed.items.map((tx) => transactionDirection(tx, OWNER)))).toEqual(new Set(["received"]));
  });

  it("marks a reverted transaction failed, and a pending one not", () => {
    const failed = parseBlockscoutAddressTransactions({ items: [{ ...firstItem(), status: "error" }], next_page_params: null });
    const pending = parseBlockscoutAddressTransactions({
      items: [{ ...firstItem(), status: null, timestamp: null }],
      next_page_params: null,
    });
    expect(failed).toMatchObject({ status: "ok", items: [{ failed: true }] });
    expect(pending).toMatchObject({ status: "ok", items: [{ failed: false, timestamp: null }] });
  });

  it("reads a contract creation as sent", () => {
    const parsed = parseBlockscoutAddressTransactions({ items: [{ ...firstItem(), to: null }], next_page_params: null });
    if (parsed.status !== "ok") throw new Error("expected ok");
    expect(parsed.items[0]?.to).toBeNull();
    expect(transactionDirection({ from: "0xowner", to: null }, OWNER)).toBe("sent");
  });

  it("reads a transaction to itself as self", () => {
    expect(transactionDirection({ from: "0xowner", to: "0xowner" }, OWNER)).toBe("self");
    expect(transactionDirection({ from: "0xother", to: "0xowner" }, OWNER)).toBe("received");
  });

  it("refuses a page that is not the envelope, or has an item that does not fit", () => {
    expect(parseBlockscoutAddressTransactions([])).toEqual({ status: "invalid_document" });
    expect(parseBlockscoutAddressTransactions({ next_page_params: null })).toEqual({ status: "invalid_document" });
    expect(parseBlockscoutAddressTransactions({ items: [{ ...firstItem(), hash: "0xdead" }] })).toEqual({
      status: "invalid_document",
    });
    expect(parseBlockscoutAddressTransactions({ items: [{ ...firstItem(), from: null }] })).toEqual({
      status: "invalid_document",
    });
    expect(parseBlockscoutAddressTransactions({ items: Array(51).fill(firstItem()) })).toEqual({
      status: "invalid_document",
    });
  });

  it("reads an empty page as no transactions", () => {
    expect(parseBlockscoutAddressTransactions({ items: [], next_page_params: null })).toEqual({
      status: "ok",
      items: [],
      hasMore: false,
    });
  });
});
