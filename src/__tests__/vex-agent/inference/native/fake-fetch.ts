/**
 * A recording stand-in for `fetch`, for the direct adapters' tests: no
 * network, every request kept (URL, method, headers, body, redirect mode),
 * and each answered by the first handler whose test matches.
 */

export interface RecordedRequest {
  readonly url: string;
  readonly method: string;
  readonly headers: Headers;
  readonly body: unknown;
  readonly redirect: RequestRedirect | undefined;
}

export interface FakeRoute {
  readonly match: (url: URL, method: string) => boolean;
  readonly respond: (request: RecordedRequest) => Response | Promise<Response>;
}

export interface FakeFetch {
  readonly fetch: typeof fetch;
  readonly requests: RecordedRequest[];
}

function urlOf(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === "string") return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function bodyOf(raw: unknown): unknown {
  if (typeof raw !== "string") return raw ?? null;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

export function fakeFetch(routes: readonly FakeRoute[]): FakeFetch {
  const requests: RecordedRequest[] = [];
  const impl = async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]): Promise<Response> => {
    const url = urlOf(input);
    const method = (init?.method ?? "GET").toUpperCase();
    const recorded: RecordedRequest = {
      url,
      method,
      headers: new Headers(init?.headers),
      body: bodyOf(init?.body),
      redirect: init?.redirect,
    };
    requests.push(recorded);
    const signal = init?.signal;
    if (signal?.aborted === true) throw signal.reason;
    const route = routes.find((candidate) => candidate.match(new URL(url), method));
    if (route === undefined) return new Response("not found", { status: 404 });
    return route.respond(recorded);
  };
  return { fetch: impl, requests };
}

/** A JSON response. */
export function jsonResponse(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

/** A server-sent-event stream of `events`, each `{ event?, data }`. */
export function sseResponse(events: readonly { readonly event?: string; readonly data: unknown }[]): Response {
  const text = events
    .map((entry) => `${entry.event !== undefined ? `event: ${entry.event}\n` : ""}data: ${JSON.stringify(entry.data)}\n\n`)
    .join("");
  return new Response(text, { status: 200, headers: { "content-type": "text/event-stream" } });
}

/** A stream that sends `events` and then fails mid-body. */
export function brokenSseResponse(events: readonly { readonly event?: string; readonly data: unknown }[]): Response {
  const encoder = new TextEncoder();
  const text = events
    .map((entry) => `${entry.event !== undefined ? `event: ${entry.event}\n` : ""}data: ${JSON.stringify(entry.data)}\n\n`)
    .join("");
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(text));
      controller.error(new TypeError("terminated"));
    },
  });
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

/** Gather an async stream into an array. */
export async function drain<T>(source: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of source) out.push(item);
  return out;
}
