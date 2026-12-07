/**
 * One keyless, timed, read-only request to a public exchange endpoint.
 *
 * Every venue client in this folder reads through here, so four rules hold
 * for all of them in one place:
 *
 *  1. A 60 SECOND CACHE per request, with in-flight dedupe. A page poll and
 *     an agent tool asking for the same tickers inside a minute cost one
 *     request, not two. Only answers are cached; a failure is retried on the
 *     next read.
 *  2. ONE READ PER HOST AT A TIME. Every request leaves from the user's one
 *     IP, and a full ticker read is heavy (Binance spot weighs 80), so two
 *     reads to the same host queue instead of racing.
 *  3. A RATE LIMIT IS RESPECTED. A 418 or 429 closes the host until its
 *     `Retry-After` has passed (60 seconds when it named none); reads in that
 *     window answer `rate_limited` without touching the network, because
 *     Binance escalates a 429 that is ignored into an IP ban.
 *  4. IT NEVER THROWS. Every failure becomes a reason the caller can show:
 *     451 or 403 is `geo_blocked`, 418 or 429 is `rate_limited`, a deadline
 *     is `timeout`, a refused connection is `network`, another status is
 *     `http`, and a body that is not the expected shape is `invalid`.
 *
 * The clock is injectable so tests drive the cache window without timers.
 */

import type { ZodType } from "zod";
import { ErrorCodes, VexError } from "../../errors.js";
import { fetchWithTimeout } from "../../utils/http.js";
import { readRetryAfterSeconds } from "../../utils/http/retry-after.js";
import {
  venueUnavailable,
  type MarketVenue,
  type UnavailableReason,
  type VenueUnavailableAnswer,
} from "../../lib/market-overview/ticker.js";

export const CEX_PUBLIC_TTL_MS = 60_000;
export const CEX_PUBLIC_TIMEOUT_MS = 15_000;
/** How long a host stays closed after a 418 or 429 that named no wait. */
export const CEX_PUBLIC_DEFAULT_COOLDOWN_MS = 60_000;
const MAX_CACHE_ENTRIES = 64;

export interface CexReadAnswer<T> {
  readonly ok: true;
  readonly value: T;
  /** Epoch milliseconds when the answer arrived on this machine. */
  readonly observedAt: number;
}

export interface CexReadFailure {
  readonly ok: false;
  readonly reason: UnavailableReason;
  readonly detail: string;
  readonly retryAfterSeconds?: number;
}

export type CexReadResult<T> = CexReadAnswer<T> | CexReadFailure;

export interface CexReadRequest<T> {
  readonly url: string;
  readonly schema: ZodType<T>;
  readonly method?: "GET" | "POST";
  /** A JSON body for POST; part of the cache key. */
  readonly body?: string;
  /** Defaults to 60 seconds. A catalogue read passes a longer window. */
  readonly ttlMs?: number;
}

export interface CexPublicReaderOptions {
  readonly now?: () => number;
  readonly timeoutMs?: number;
}

interface CacheEntry {
  readonly answer: CexReadAnswer<unknown>;
  readonly expiresAt: number;
}

export class CexPublicReader {
  /** The reader's clock, so a venue stamps a failure with the same time source. */
  readonly now: () => number;
  private readonly timeoutMs: number;
  private readonly cache = new Map<string, CacheEntry>();
  private readonly inFlight = new Map<string, Promise<CexReadResult<unknown>>>();
  private readonly hostTails = new Map<string, Promise<void>>();
  private readonly closedUntil = new Map<string, number>();

  constructor(options: CexPublicReaderOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.timeoutMs = options.timeoutMs ?? CEX_PUBLIC_TIMEOUT_MS;
  }

  async read<T>(request: CexReadRequest<T>): Promise<CexReadResult<T>> {
    const host = hostOf(request.url);
    return this.memo(
      `${request.method ?? "GET"} ${request.url} ${request.body ?? ""}`,
      host,
      request.ttlMs ?? CEX_PUBLIC_TTL_MS,
      () => this.fetchOnce(host, request),
    );
  }

  /**
   * The same cache, dedupe and one-read-per-host rules for a source that
   * reads through its own client rather than through `read`. `run` must not
   * throw: it answers a failure the way `read` does.
   */
  async readVia<T>(source: {
    readonly key: string;
    readonly host: string;
    readonly ttlMs?: number;
    readonly run: () => Promise<CexReadResult<T>>;
  }): Promise<CexReadResult<T>> {
    return this.memo(`via ${source.key}`, source.host, source.ttlMs ?? CEX_PUBLIC_TTL_MS, source.run);
  }

  private async memo<T>(
    key: string,
    host: string,
    ttlMs: number,
    run: () => Promise<CexReadResult<T>>,
  ): Promise<CexReadResult<T>> {
    const cached = this.cache.get(key);
    if (cached !== undefined && cached.expiresAt > this.now()) {
      return cached.answer as CexReadAnswer<T>;
    }

    const existing = this.inFlight.get(key);
    if (existing !== undefined) return existing as Promise<CexReadResult<T>>;

    const promise = this.oneAtATime(host, async () => {
      const result = await run();
      if (result.ok && ttlMs > 0) this.remember(key, result, ttlMs);
      return result;
    });
    this.inFlight.set(key, promise);
    try {
      return await promise;
    } finally {
      this.inFlight.delete(key);
    }
  }

  private async fetchOnce<T>(host: string, request: CexReadRequest<T>): Promise<CexReadResult<T>> {
    const closedUntil = this.closedUntil.get(host);
    if (closedUntil !== undefined) {
      const waitMs = closedUntil - this.now();
      if (waitMs > 0) {
        return {
          ok: false,
          reason: "rate_limited",
          detail: "waiting out the venue's rate limit",
          retryAfterSeconds: Math.ceil(waitMs / 1000),
        };
      }
      this.closedUntil.delete(host);
    }

    let response: Response;
    try {
      response = await fetchWithTimeout(request.url, {
        method: request.method ?? "GET",
        headers: {
          Accept: "application/json",
          ...(request.body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(request.body === undefined ? {} : { body: request.body }),
        timeoutMs: this.timeoutMs,
      });
    } catch (err) {
      if (err instanceof VexError && err.code === ErrorCodes.HTTP_TIMEOUT) {
        return { ok: false, reason: "timeout", detail: `no answer within ${this.timeoutMs}ms` };
      }
      return { ok: false, reason: "network", detail: "the venue could not be reached" };
    }

    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      return this.refusal(host, response);
    }

    let raw: unknown;
    try {
      raw = await response.json();
    } catch {
      return { ok: false, reason: "invalid", detail: "the body was not JSON" };
    }
    const parsed = request.schema.safeParse(raw);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const where = issue === undefined ? "<root>" : issue.path.join(".") || "<root>";
      return { ok: false, reason: "invalid", detail: `unexpected shape at ${where}` };
    }
    return { ok: true, value: parsed.data, observedAt: this.now() };
  }

  private refusal(host: string, response: Response): CexReadFailure {
    const status = response.status;
    const detail = `HTTP ${status}`;
    if (status === 451 || status === 403) return { ok: false, reason: "geo_blocked", detail };
    if (status === 418 || status === 429) {
      const retryAfterSeconds = readRetryAfterSeconds(response.headers, 429, this.now());
      const waitMs =
        retryAfterSeconds === undefined ? CEX_PUBLIC_DEFAULT_COOLDOWN_MS : retryAfterSeconds * 1000;
      this.closedUntil.set(host, this.now() + waitMs);
      return {
        ok: false,
        reason: "rate_limited",
        detail,
        ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
      };
    }
    return { ok: false, reason: "http", detail };
  }

  /** Queue `task` behind any read already running against `host`. */
  private async oneAtATime<R>(host: string, task: () => Promise<R>): Promise<R> {
    const previous = this.hostTails.get(host) ?? Promise.resolve();
    let release: () => void = () => undefined;
    const done = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => done);
    this.hostTails.set(host, tail);
    await previous;
    try {
      return await task();
    } finally {
      release();
      if (this.hostTails.get(host) === tail) this.hostTails.delete(host);
    }
  }

  private remember(key: string, answer: CexReadAnswer<unknown>, ttlMs: number): void {
    this.cache.delete(key);
    this.cache.set(key, { answer, expiresAt: this.now() + ttlMs });
    while (this.cache.size > MAX_CACHE_ENTRIES) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }
}

function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

let shared: CexPublicReader | undefined;

/** The process-wide reader, so the page and the tools share one cache. */
export function getCexPublicReader(): CexPublicReader {
  shared ??= new CexPublicReader();
  return shared;
}

/** The venue answer for a read that failed. */
export function unavailableFrom(
  venue: MarketVenue,
  failure: CexReadFailure,
  observedAt: number,
): VenueUnavailableAnswer {
  return venueUnavailable(venue, failure.reason, failure.detail, observedAt, failure.retryAfterSeconds);
}
