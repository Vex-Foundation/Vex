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
});
