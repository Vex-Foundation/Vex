import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { CexPublicReader } from "../../tools/cex-public/read.js";

const schema = z.object({ price: z.string() });

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
    ...init,
  });
}

function clock(start = 1_000_000): { now: () => number; advance: (ms: number) => void } {
  let t = start;
  return { now: () => t, advance: (ms) => (t += ms) };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("CexPublicReader", () => {
  it("answers with the validated body and the time it arrived", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ price: "1.5" }));
    vi.stubGlobal("fetch", fetchMock);
    const c = clock();
    const reader = new CexPublicReader({ now: c.now });

    const result = await reader.read({ url: "https://a.example/t", schema });

    expect(result).toEqual({ ok: true, value: { price: "1.5" }, observedAt: 1_000_000 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("serves a repeat read from the cache for 60 seconds, then reads again", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ price: "1" }));
    vi.stubGlobal("fetch", fetchMock);
    const c = clock();
    const reader = new CexPublicReader({ now: c.now });

    await reader.read({ url: "https://a.example/t", schema });
    c.advance(59_999);
    await reader.read({ url: "https://a.example/t", schema });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    c.advance(1);
    await reader.read({ url: "https://a.example/t", schema });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("honours a longer window for a catalogue read", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ price: "1" }));
    vi.stubGlobal("fetch", fetchMock);
    const c = clock();
    const reader = new CexPublicReader({ now: c.now });

    await reader.read({ url: "https://a.example/info", schema, ttlMs: 3_600_000 });
    c.advance(3_599_999);
    await reader.read({ url: "https://a.example/info", schema, ttlMs: 3_600_000 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("joins a second caller to the read already in flight", async () => {
    let resolve: (r: Response) => void = () => undefined;
    const fetchMock = vi.fn(
      () => new Promise<Response>((r) => {
        resolve = r;
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const reader = new CexPublicReader({ now: clock().now });

    const first = reader.read({ url: "https://a.example/t", schema });
    const second = reader.read({ url: "https://a.example/t", schema });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    resolve(jsonResponse({ price: "2" }));

    expect(await first).toEqual(await second);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps POST bodies apart in the cache", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse({ price: "3" }));
    vi.stubGlobal("fetch", fetchMock);
    const reader = new CexPublicReader({ now: clock().now });

    await reader.read({ url: "https://a.example/info", schema, method: "POST", body: '{"a":1}' });
    await reader.read({ url: "https://a.example/info", schema, method: "POST", body: '{"a":2}' });
    await reader.read({ url: "https://a.example/info", schema, method: "POST", body: '{"a":1}' });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const init = fetchMock.mock.calls[0]?.[1];
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe('{"a":1}');
  });

  it("runs one read per host at a time, and different hosts in parallel", async () => {
    const pending: Array<{ url: string; resolve: (r: Response) => void }> = [];
    const fetchMock = vi.fn(
      (url: string) => new Promise<Response>((resolve) => {
        pending.push({ url, resolve });
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const reader = new CexPublicReader({ now: clock().now });

    const a1 = reader.read({ url: "https://a.example/one", schema });
    const a2 = reader.read({ url: "https://a.example/two", schema });
    const b1 = reader.read({ url: "https://b.example/one", schema });

    await vi.waitFor(() => expect(pending.map((p) => p.url)).toEqual([
      "https://a.example/one",
      "https://b.example/one",
    ]));

    pending[0]?.resolve(jsonResponse({ price: "1" }));
    await a1;
    await vi.waitFor(() => expect(pending).toHaveLength(3));
    expect(pending[2]?.url).toBe("https://a.example/two");

    pending[1]?.resolve(jsonResponse({ price: "1" }));
    pending[2]?.resolve(jsonResponse({ price: "1" }));
    await Promise.all([a2, b1]);
  });

  it.each([
    [451, "geo_blocked"],
    [403, "geo_blocked"],
    [500, "http"],
    [404, "http"],
  ] as const)("answers status %i as %s and does not cache it", async (status, reason) => {
    const fetchMock = vi.fn(async () => jsonResponse({ msg: "no" }, { status }));
    vi.stubGlobal("fetch", fetchMock);
    const reader = new CexPublicReader({ now: clock().now });

    const result = await reader.read({ url: "https://a.example/t", schema });
    expect(result).toEqual({ ok: false, reason, detail: `HTTP ${status}` });

    await reader.read({ url: "https://a.example/t", schema });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([418, 429])(
    "answers %i as rate_limited, keeps Retry-After, and stays off the host until it passes",
    async (status) => {
      const fetchMock = vi.fn(async () =>
        jsonResponse({}, { status, headers: { "retry-after": "30" } }),
      );
      vi.stubGlobal("fetch", fetchMock);
      const c = clock();
      const reader = new CexPublicReader({ now: c.now });

      expect(await reader.read({ url: "https://a.example/t", schema })).toEqual({
        ok: false,
        reason: "rate_limited",
        detail: `HTTP ${status}`,
        retryAfterSeconds: 30,
      });

      c.advance(10_000);
      const closed = await reader.read({ url: "https://a.example/other", schema });
      expect(closed).toMatchObject({ ok: false, reason: "rate_limited", retryAfterSeconds: 20 });
      expect(fetchMock).toHaveBeenCalledTimes(1);

      c.advance(20_000);
      fetchMock.mockImplementation(async () => jsonResponse({ price: "1" }));
      expect((await reader.read({ url: "https://a.example/t", schema })).ok).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    },
  );

  it("closes the host for 60 seconds when a 429 names no wait", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({}, { status: 429 }));
    vi.stubGlobal("fetch", fetchMock);
    const c = clock();
    const reader = new CexPublicReader({ now: c.now });

    const first = await reader.read({ url: "https://a.example/t", schema });
    expect(first).toEqual({ ok: false, reason: "rate_limited", detail: "HTTP 429" });
    c.advance(59_000);
    expect(await reader.read({ url: "https://a.example/t", schema })).toMatchObject({
      reason: "rate_limited",
      retryAfterSeconds: 1,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("answers a deadline as timeout", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener("abort", () => {
              reject(new DOMException("aborted", "AbortError"));
            });
          }),
      ),
    );
    const reader = new CexPublicReader({ now: clock().now, timeoutMs: 20 });

    expect(await reader.read({ url: "https://a.example/t", schema })).toEqual({
      ok: false,
      reason: "timeout",
      detail: "no answer within 20ms",
    });
  });

  it("answers an unreachable host as network", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new TypeError("fetch failed");
    }));
    const reader = new CexPublicReader({ now: clock().now });

    expect(await reader.read({ url: "https://a.example/t", schema })).toEqual({
      ok: false,
      reason: "network",
      detail: "the venue could not be reached",
    });
  });

  it("answers a body that is not JSON as invalid", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("<html>", { status: 200 })));
    const reader = new CexPublicReader({ now: clock().now });

    expect(await reader.read({ url: "https://a.example/t", schema })).toEqual({
      ok: false,
      reason: "invalid",
      detail: "the body was not JSON",
    });
  });

  it("answers a body of the wrong shape as invalid, naming where", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ price: 1 })));
    const reader = new CexPublicReader({ now: clock().now });

    expect(await reader.read({ url: "https://a.example/t", schema })).toEqual({
      ok: false,
      reason: "invalid",
      detail: "unexpected shape at price",
    });
  });
});
