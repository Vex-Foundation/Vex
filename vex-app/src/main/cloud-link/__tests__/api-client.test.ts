import { describe, expect, it, vi } from "vitest";
import { createCloudLinkApi } from "../api-client.js";

const PASS = `vxd_${"p".repeat(43)}`;
const answering = (status: number, body: string) =>
  vi.fn<typeof fetch>(async () => new Response(body, { status }));
const api = (fetch: typeof globalThis.fetch) => createCloudLinkApi({ origin: () => "https://cloud.test", fetch });

describe("createCloudLinkApi", () => {
  it("sends the pass only in the header, with no cookies and no redirects", async () => {
    const fetch = answering(200, JSON.stringify({ status: "active", expiresAt: "2027-01-01T00:00:00.000Z" }));
    expect((await api(fetch).status(PASS)).ok).toBe(true);
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe("https://cloud.test/api/desktop-link");
    expect(init).toMatchObject({ credentials: "omit", redirect: "error", headers: { authorization: `Bearer ${PASS}` } });
  });

  it("believes only Cloud's own word that the link is over", async () => {
    const ended = JSON.stringify({ error: "link_ended" });
    expect(await api(answering(401, ended)).status(PASS)).toEqual({ ok: false, failure: "link_ended" });
    for (const [status, body] of [
      [401, "<html>proxy sign-in</html>"],
      [401, "{}"],
      [404, ended],
      [500, ended],
      [502, ""],
      [200, "<html></html>"],
      [200, JSON.stringify({ status: "something new" })],
      [200, "x".repeat(20_000)],
    ] as const)
      expect(await api(answering(status, body)).status(PASS)).toEqual({ ok: false, failure: "unavailable" });
    const offline = vi.fn<typeof fetch>(async () => {
      throw new TypeError("offline");
    });
    expect(await api(offline).status(PASS)).toEqual({ ok: false, failure: "unavailable" });
  });

  describe("a sending", () => {
    const request = { requestKey: "3f0c9c1e-6a57-4a0e-9b1c-2f2b8c1d7e10", items: [{ kind: "memory" as const, text: "Short." }] };
    const receipt = { importId: "8d6c1a52-0f4e-4a57-9d1a-6f0f3f3a1b11", items: 1, expiresAt: "2027-01-03T00:00:00.000Z" };
    const send = (fetch: typeof globalThis.fetch, signal = new AbortController().signal) => api(fetch).sendImport(PASS, request, signal);

    it("posts once to the one path, with no cookies and no redirects", async () => {
      const fetch = answering(200, JSON.stringify(receipt));
      expect(await send(fetch)).toEqual({ ok: true, value: receipt });
      expect(fetch).toHaveBeenCalledOnce();
      const [url, init] = fetch.mock.calls[0] ?? [];
      expect(url).toBe("https://cloud.test/api/desktop-link/imports");
      expect(init).toMatchObject({ method: "POST", credentials: "omit", redirect: "error", headers: { authorization: `Bearer ${PASS}` } });
      expect(JSON.parse(String(init?.body))).toEqual(request);
      expect(String(init?.body)).not.toContain(PASS);
    });

    it.each([
      [401, "link_ended"],
      [409, "unconfirmed"],
      [404, "not_available"],
      [400, "invalid_request"],
      [413, "too_large"],
      [409, "too_many_imports"],
      [409, "request_changed"],
      [429, "rate_limited"],
      [503, "unavailable"],
    ])("reads %i %s, and only with its own status", async (status, error) => {
      expect(await send(answering(status, JSON.stringify({ error })))).toEqual({ ok: false, failure: error });
      expect(await send(answering(418, JSON.stringify({ error })))).toEqual({ ok: false, failure: "unavailable" });
    });

    it("calls everything unclear unavailable, an ended call included", async () => {
      expect(await send(answering(200, "{}"))).toEqual({ ok: false, failure: "unavailable" });
      expect(await send(answering(413, "<html></html>"))).toEqual({ ok: false, failure: "unavailable" });
      const abort = new AbortController();
      const hanging = vi.fn<typeof fetch>(
        async (_url, init) =>
          new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted")))),
      );
      const pending = send(hanging, abort.signal);
      abort.abort();
      expect(await pending).toEqual({ ok: false, failure: "unavailable" });
    });
  });

  describe("taking a sending back", () => {
    const requestKey = "3f0c9c1e-6a57-4a0e-9b1c-2f2b8c1d7e10";
    const withdraw = (fetch: typeof globalThis.fetch) => api(fetch).withdrawImport(PASS, requestKey, new AbortController().signal);

    it("posts the key alone, and reads the three answers", async () => {
      for (const status of ["withdrawn", "started", "unknown"]) {
        const fetch = answering(200, JSON.stringify({ status }));
        expect(await withdraw(fetch)).toEqual({ ok: true, value: { status } });
        const [url, init] = fetch.mock.calls[0] ?? [];
        expect(url).toBe("https://cloud.test/api/desktop-link/imports/withdraw");
        expect(init).toMatchObject({ method: "POST", credentials: "omit", redirect: "error", headers: { authorization: `Bearer ${PASS}` } });
        expect(JSON.parse(String(init?.body))).toEqual({ requestKey });
      }
    });

    it("takes no other answer for a yes", async () => {
      for (const [status, body] of [[200, "{}"], [200, '{"status":"gone"}'], [404, '{"status":"withdrawn"}'], [500, ""]] as const)
        expect(await withdraw(answering(status, body))).toEqual({ ok: false, failure: "unavailable" });
      expect(await withdraw(answering(429, '{"error":"rate_limited"}'))).toEqual({ ok: false, failure: "rate_limited" });
    });
  });
});
