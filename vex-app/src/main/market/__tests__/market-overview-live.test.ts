/**
 * The Market overview page's reads live: ten minutes of the page's polling
 * against the real venues, then the page closed, with one venue down.
 *
 * Gated: runs only with `VEX_MARKET_OVERVIEW_LIVE=1`. It drives the SHIPPED
 * main-process service (`MarketOverviewService` with its default deps, the
 * same handlers the `market` tools run) the way the page drives it: one read,
 * the next armed 60 seconds after it settles (`OVERVIEW_POLL_MS` in the
 * renderer's `market-overview.ts`), and a second window asking for the same
 * view at the same moment. Every request leaves through `fetch`, which is
 * wrapped here to count requests per host and how many overlap.
 *
 * The venue that is down: every request to www.okx.com fails the way an
 * unresolvable name does (the stand-in for a hosts-file block), and every
 * answer must name OKX as unavailable.
 *
 * WHAT THIS DOES NOT PROVE. It is not the app: the renderer's poll is
 * emulated with its own constant, and the visibility pause is the renderer
 * test's (`market-overview-poll.test.tsx`). The run in the app with
 * www.okx.com blocked is recorded in `src/tools/cex-public/CexPublic.md`.
 */

import { writeFileSync } from "node:fs";
import { afterAll, describe, expect, it, vi } from "vitest";
import { MarketOverviewService } from "../market-overview-service.js";

const RUN_LIVE = process.env.VEX_MARKET_OVERVIEW_LIVE === "1";
const describeLive = RUN_LIVE ? describe : describe.skip;

const POLL_MS = 60_000;
const RUN_MS = 10 * 60_000;
const QUIET_AFTER_CLOSE_MS = 90_000;
const BLOCKED_HOST = "www.okx.com";

const EXPECT_UNAVAILABLE = new Set(
  (process.env.VEX_CEX_PUBLIC_EXPECT_UNAVAILABLE ?? "")
    .split(",")
    .map((v) => v.trim())
    .filter((v) => v.length > 0),
);

interface RequestLog {
  readonly host: string;
  readonly startedAt: number;
}

const started: RequestLog[] = [];
const openByHost = new Map<string, number>();
const maxOpenByHost = new Map<string, number>();

const realFetch = globalThis.fetch;
function countingFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input));
  const host = url.hostname;
  started.push({ host, startedAt: Date.now() });
  const open = (openByHost.get(host) ?? 0) + 1;
  openByHost.set(host, open);
  maxOpenByHost.set(host, Math.max(maxOpenByHost.get(host) ?? 0, open));
  const done = (): void => {
    openByHost.set(host, (openByHost.get(host) ?? 1) - 1);
  };
  if (host === BLOCKED_HOST) {
    done();
    return Promise.reject(new TypeError(`fetch failed: getaddrinfo ENOTFOUND ${host}`));
  }
  return realFetch(input, init).finally(done);
}

/**
 * The run's own record: printed to stderr as it goes, and written whole to
 * `VEX_MARKET_OVERVIEW_LIVE_OUT` when that names a file, even on a failure.
 */
const lines: string[] = [];
function note(line: string): void {
  const stamped = `${new Date().toISOString()} ${line}`;
  lines.push(stamped);
  process.stderr.write(`${stamped}\n`);
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function hostCounts(since = 0): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const r of started) if (r.startedAt >= since) counts[r.host] = (counts[r.host] ?? 0) + 1;
  return counts;
}

afterAll(() => {
  vi.unstubAllGlobals();
  const out = process.env.VEX_MARKET_OVERVIEW_LIVE_OUT;
  if (out !== undefined && out.length > 0) writeFileSync(out, `${lines.join("\n")}\n`);
});

describeLive("Market overview page reads, live", () => {
  it(
    "polls for ten minutes with no overlap, names the venue that is down, and goes quiet when closed",
    async () => {
      vi.stubGlobal("fetch", countingFetch);
      const service = new MarketOverviewService();
      const input = { venue: "merged" as const, includeStocks: false };
      const runStart = Date.now();
      let reading = false;
      let overlaps = 0;
      const polls: { readonly at: number; readonly ms: number; readonly requests: Record<string, number> }[] = [];

      // The page open: read, then arm the next read 60 s after this one settles.
      while (Date.now() - runStart < RUN_MS) {
        if (reading) overlaps += 1;
        reading = true;
        const at = Date.now();
        const controller = new AbortController();
        // A second window asks for the same view at the same moment.
        const [answer, twin] = await Promise.all([
          service.readMovers(input, controller.signal),
          service.readMovers(input, new AbortController().signal),
        ]);
        reading = false;
        expect(twin).toBe(answer);
        note(`[overview-live]   venues ${answer.venues.map((v) => `${v.venue}:${v.status}${v.reason === undefined ? "" : `(${v.reason})`}`).join(", ")}`);
        const okx = answer.venues.find((v) => v.venue === "okx");
        expect(okx).toMatchObject({ status: "unavailable", reason: "network" });
        expect(answer.unavailableNote ?? "").toContain("okx (network)");
        for (const v of answer.venues) {
          if (v.venue === "okx") continue;
          if (EXPECT_UNAVAILABLE.has(v.venue)) expect(v.status, v.venue).toBe("unavailable");
          else expect(v.status, `${v.venue} did not answer`).toBe("ok");
        }
        expect(answer.gainers.length + answer.losers.length).toBeGreaterThan(0);
        const requests = hostCounts(at);
        polls.push({ at: at - runStart, ms: Date.now() - at, requests });
        note(
          `[overview-live] poll ${String(polls.length)} at +${String(Math.round((at - runStart) / 1000))}s took ${String(Date.now() - at)}ms; requests ${JSON.stringify(requests)}; top gainer ${answer.gainers[0]?.base ?? "-"} ${answer.gainers[0]?.changePct24h.toFixed(2) ?? ""}%`,
        );
        if (Date.now() - runStart + POLL_MS >= RUN_MS) break;
        await sleep(POLL_MS);
      }

      // The page closes while idle: no timer is left, so nothing more is asked.
      const closedAt = Date.now();
      await sleep(QUIET_AFTER_CLOSE_MS);
      const afterIdleClose = hostCounts(closedAt);
      note(`[overview-live] requests in the ${String(QUIET_AFTER_CLOSE_MS / 1000)}s after closing while idle: ${JSON.stringify(afterIdleClose)}`);

      // The page closes mid-read: the read is abandoned, and once it settles
      // nothing more is asked. Requests the abandoned read had queued may
      // still start before it settles; they are counted and printed.
      const midController = new AbortController();
      const abandoned = service.readMovers(input, midController.signal);
      await sleep(200);
      const closedMidAt = Date.now();
      midController.abort();
      await expect(abandoned).rejects.toMatchObject({ name: "AbortError" });
      const inFlightAfterAbort = service.readsInFlight;
      await sleep(30_000);
      const settledAt = Date.now();
      const startedWhileSettling = hostCounts(closedMidAt);
      await sleep(QUIET_AFTER_CLOSE_MS);
      const afterSettled = hostCounts(settledAt);
      note(
        `[overview-live] closed mid-read: reads in flight after abort ${String(inFlightAfterAbort)}; requests started in the 30s after: ${JSON.stringify(startedWhileSettling)}; in the ${String(QUIET_AFTER_CLOSE_MS / 1000)}s after that: ${JSON.stringify(afterSettled)}`,
      );

      const maxOpen = Object.fromEntries(maxOpenByHost);
      note(`[overview-live] ${String(polls.length)} polls; requests per host ${JSON.stringify(hostCounts())}; most open at once per host ${JSON.stringify(maxOpen)}`);

      expect(polls.length).toBeGreaterThanOrEqual(5);
      expect(overlaps).toBe(0);
      for (const [host, most] of maxOpenByHost) expect(most, `${host} had overlapping requests`).toBeLessThanOrEqual(1);
      expect(afterIdleClose).toEqual({});
      expect(inFlightAfterAbort).toBe(0);
      expect(afterSettled).toEqual({});
      // The second window never cost a request: each poll asks each host no
      // more than the first poll did (which also filled the hour-long caches).
      const first = polls[0]?.requests ?? {};
      for (const poll of polls.slice(1)) {
        for (const [host, count] of Object.entries(poll.requests)) {
          expect(count, `${host} at +${String(poll.at)}ms`).toBeLessThanOrEqual(first[host] ?? 0);
        }
      }
    },
    RUN_MS + QUIET_AFTER_CLOSE_MS * 2 + 4 * 60_000,
  );
});
