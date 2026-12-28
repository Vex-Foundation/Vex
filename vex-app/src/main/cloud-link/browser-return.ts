/**
 * The way back from the browser: a listener on 127.0.0.1, on a port the
 * system picks, open only while one link is being made (RFC 8252 section 7.3).
 *
 * Any page or program on this computer can reach the port. Only a request
 * with this attempt's `state` is taken, once; everything else gets a plain
 * 400 and the wait goes on, so nobody can end it from outside. The code it
 * carries is worthless without the proof, which never leaves this process.
 */

import { timingSafeEqual } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

export interface BrowserReturn {
  readonly port: number;
  /** The code, or null once the wait was closed or ran out. */
  readonly code: Promise<string | null>;
  close(): void;
}

const CODE = /^[A-Za-z0-9_-]{43}$/;

const PAGE = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Go back to VEX Desktop</title>
<style>body{margin:0;min-height:100vh;display:grid;place-content:center;gap:12px;padding:24px;box-sizing:border-box;text-align:center;background:#000;color:#fff;font:18px system-ui}h1{margin:0;font-size:28px;font-weight:500}p{margin:0;color:#aaa}</style>
<h1>One step left in VEX Desktop</h1>
<p>VEX Desktop should be in front now. If it is not, open it and confirm your account there.</p>
<p>You can close this tab.</p>
<script>history.replaceState(null,"","/done")</script></html>`;

const HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  connection: "close",
} as const;

function sameText(a: string, b: string): boolean {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
}

/** The code of a genuine return, or null for any other request. */
function codeOf(request: http.IncomingMessage, port: number, state: string): string | null {
  if (request.method !== "GET" || request.headers.host !== `127.0.0.1:${port}`) return null;
  let url: URL;
  try {
    url = new URL(request.url ?? "", `http://127.0.0.1:${port}`);
  } catch {
    return null;
  }
  const code = url.searchParams.get("code");
  if (url.pathname !== "/vex-link" || code === null || !CODE.test(code)) return null;
  return sameText(url.searchParams.get("state") ?? "", state) ? code : null;
}

export async function listenForBrowserReturn(state: string, timeoutMs: number): Promise<BrowserReturn> {
  let settle: (code: string | null) => void = () => undefined;
  const code = new Promise<string | null>((resolve) => {
    settle = resolve;
  });
  const server = http.createServer((request, response) => {
    const port = (server.address() as AddressInfo | null)?.port ?? 0;
    const taken = codeOf(request, port, state);
    if (taken === null) {
      response.writeHead(400, { ...HEADERS, "content-type": "text/plain" }).end("Not a VEX link.");
      return;
    }
    response.writeHead(200, HEADERS).end(PAGE, () => close(taken));
  });
  server.requestTimeout = 5_000;
  const close = (result: string | null = null): void => {
    clearTimeout(timer);
    settle(result);
    server.close();
    server.closeIdleConnections();
  };
  const timer = setTimeout(() => close(), timeoutMs);
  timer.unref();
  await new Promise<void>((resolve, reject) => {
    server.once("error", (cause) => {
      clearTimeout(timer);
      reject(cause);
    });
    server.listen(0, "127.0.0.1", resolve);
  });
  return { port: (server.address() as AddressInfo).port, code, close: () => close() };
}
