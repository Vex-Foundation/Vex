import { describe, expect, it } from "vitest";
import { cloudImportRequestSchema } from "../wire.js";

const SAMPLE = `{"requestKey":"3f0c9c1e-6a57-4a0e-9b1c-2f2b8c1d7e10","items":[
{"kind":"watchlist","asset":{"type":"token","chain":"solana","address":"So11111111111111111111111111111111111111112"},"label":"SOL"},
{"kind":"watchlist","asset":{"type":"lighter","environment":"core","product":"perp","symbol":"BTC"},"label":"BTC"},
{"kind":"wallet","chain":"base","address":"0x00000000000000000000000000000000000000aa","label":null},
{"kind":"alert","asset":{"type":"token","chain":"ethereum","address":"0x00000000000000000000000000000000000000bb"},"label":"TEST","condition":"above","value":"4000.5","note":"take a look"},
{"kind":"memory","text":"Prefers small positions and tight stops."},
{"kind":"profile","field":"timezone","value":"Europe/Warsaw"},
{"kind":"chat","title":"Funding rates","summary":"We compared funding on two venues.\\nNext: check again on Monday."},
{"kind":"mission","title":null,"goal":"Watch ETH funding and tell me when it turns negative."},
{"kind":"tool","name":"Docs","endpoint":"https://mcp.example.com/sse"}]}`;

const requestKey = "3f0c9c1e-6a57-4a0e-9b1c-2f2b8c1d7e10";
const accepts = (...items: object[]) => cloudImportRequestSchema.safeParse({ requestKey, items }).success;

describe("the sending's body", () => {
  it("is the agreed sample, unchanged", () => {
    const sample: unknown = JSON.parse(SAMPLE);
    expect(cloudImportRequestSchema.parse(sample)).toEqual(sample);
  });

  it("refuses anything beside it", () => {
    expect(accepts()).toBe(false);
    expect(accepts({ kind: "memory", text: "a", id: 1 })).toBe(false);
    expect(accepts({ kind: "memory", text: "two\nlines" })).toBe(false);
    expect(accepts({ kind: "memory", text: "turned \u202Earound" })).toBe(false);
    expect(accepts({ kind: "memory", text: "x".repeat(281) })).toBe(false);
    for (const value of ["0", "0.00", "-1", "1e5", "01", ".5"])
      expect(accepts({ kind: "alert", asset: { type: "token", chain: "base", address: "0x1" }, label: "A", condition: "above", value, note: null })).toBe(false);
    for (const endpoint of ["http://a.test/", "https://u:p@a.test/", "https://a.test/?k=1", "https://a.test/#x", "https://a.test/?"])
      expect(accepts({ kind: "tool", name: "A", endpoint })).toBe(false);
  });

  it("holds the limit of each kind and one value of each profile field", () => {
    const tool = { kind: "tool", name: "A", endpoint: "https://a.test/" };
    expect(accepts(...Array.from({ length: 5 }, () => tool))).toBe(true);
    expect(accepts(...Array.from({ length: 6 }, () => tool))).toBe(false);
    const name = { kind: "profile", field: "display_name", value: "A" };
    expect(accepts(name, name)).toBe(false);
  });
});
