/**
 * A stubbed `fetch` that answers by URL (and POST body), for the venue client
 * tests. A request nobody routed fails the test loudly instead of reaching the
 * network.
 */

import { vi } from "vitest";

export type Route = Response | (() => Response);

export interface RoutedFetch {
  readonly fetch: ReturnType<typeof vi.fn>;
  /** Every URL requested, with ` <body>` appended for a POST. */
  readonly calls: string[];
}

export function routeKey(url: string, body?: string): string {
  return body === undefined ? url : `${url} ${body}`;
}

export function stubRoutes(routes: Readonly<Record<string, Route>>): RoutedFetch {
  const calls: string[] = [];
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const body = typeof init?.body === "string" ? init.body : undefined;
    const key = routeKey(url, body);
    calls.push(key);
    const route = routes[key];
    if (route === undefined) throw new Error(`unrouted request: ${key}`);
    return typeof route === "function" ? route() : route.clone();
  });
  vi.stubGlobal("fetch", fetchMock);
  return { fetch: fetchMock, calls };
}

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
