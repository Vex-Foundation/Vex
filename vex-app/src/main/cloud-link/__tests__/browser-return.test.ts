import http from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { type BrowserReturn, listenForBrowserReturn } from "../browser-return.js";

const STATE = "s".repeat(43);
const CODE = "c".repeat(43);
const GOOD = `/vex-link?code=${CODE}&state=${STATE}`;

let open: BrowserReturn | null = null;
afterEach(() => open?.close());

async function listen(timeoutMs = 5_000): Promise<BrowserReturn> {
  open = await listenForBrowserReturn(STATE, timeoutMs);
  return open;
}

function request(port: number, path: string, options: http.RequestOptions = {}): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    http
      .request({ host: "127.0.0.1", port, path, ...options }, (response) => {
        let body = "";
        response.on("data", (chunk) => (body += chunk));
        response.on("end", () => resolve({ status: response.statusCode ?? 0, body }));
      })
      .on("error", reject)
      .end();
  });
}

describe("listenForBrowserReturn", () => {
  it("takes the code of this attempt, answers a page without it, and closes", async () => {
    const back = await listen();
    const page = await request(back.port, GOOD);
    expect(page.status).toBe(200);
    expect(page.body).toContain("One step left in VEX Desktop");
    expect(page.body).not.toContain(CODE);
    expect(await back.code).toBe(CODE);
    await expect(request(back.port, GOOD)).rejects.toThrow();
  });

  it("ignores every other request and keeps waiting", async () => {
    const back = await listen();
    const strangers: [string, http.RequestOptions?][] = [
      ["/"],
      ["/vex-link"],
      [`/vex-link?code=${CODE}`],
      [`/vex-link?code=${CODE}&state=${"x".repeat(43)}`],
      [`/vex-link?code=short&state=${STATE}`],
      [`/other?code=${CODE}&state=${STATE}`],
      [GOOD, { method: "POST" }],
      [GOOD, { headers: { host: "evil.test" } }],
    ];
    for (const [path, options] of strangers) expect((await request(back.port, path, options)).status).toBe(400);
    expect((await request(back.port, GOOD)).status).toBe(200);
    expect(await back.code).toBe(CODE);
  });

  it("gives up after its time, and when closed", async () => {
    expect(await (await listen(20)).code).toBeNull();
    const back = await listen();
    back.close();
    expect(await back.code).toBeNull();
  });
});
