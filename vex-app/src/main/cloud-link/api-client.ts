/**
 * The requests VEX Desktop makes to VEX Cloud: four about its own link, one
 * that sends the items the user picked, and one that takes a mission back and
 * learns only whether it was started there.
 *
 * The pass travels only in the `Authorization` header, to the one built-in
 * origin, with no cookies and no redirects. Answers are read under a size
 * and time limit. Only Cloud's own `link_ended` means the link is over: a
 * 404, a 5xx, a proxy's page or no answer at all is `unavailable`, so a bad
 * network never makes the app forget a working link.
 */

import type { CloudLinkProblem } from "@shared/schemas/cloud-link.js";
import { z } from "zod";
import type { CloudImportRequest } from "../cloud-send/wire.js";
import { log } from "../logger/index.js";

const TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 16 * 1024;

export type CloudLinkFailure = Exclude<CloudLinkProblem, "locked" | "browser_failed" | "timed_out">;

/** How Cloud can refuse a sending. `unavailable` is also "no clear answer". */
export type CloudImportFailure =
  | "link_ended"
  | "unconfirmed"
  | "not_available"
  | "invalid_request"
  | "too_large"
  | "too_many_imports"
  | "request_changed"
  | "rate_limited"
  | "unavailable";

export type CloudLinkCall<T, F extends string = CloudLinkFailure> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly failure: F };

const exchangeSchema = z.object({
  linkId: z.string().min(1).max(64),
  account: z.object({
    email: z.string().min(1).max(320).nullable(),
    wallet: z.string().min(1).max(128).nullable(),
  }),
});
const confirmSchema = z.object({ expiresAt: z.string().min(1).max(40) });
const statusSchema = z.object({
  status: z.enum(["active", "unconfirmed"]),
  expiresAt: z.string().min(1).max(40),
});
const endSchema = z.object({ status: z.literal("revoked") });

const importSchema = z.object({
  importId: z.uuid(),
  items: z.number().int().min(1).max(200),
  expiresAt: z.string().min(1).max(40),
});

const withdrawSchema = z.object({ status: z.enum(["withdrawn", "started", "unknown"]) });
export type CloudWithdrawal = z.infer<typeof withdrawSchema>["status"];

type Refusals<F extends string> = Readonly<Record<string, { readonly status: number; readonly failure: F }>>;

/** Cloud's refusals by name, each with the status it must come with. */
const REFUSALS: Refusals<CloudLinkFailure> = {
  link_ended: { status: 401, failure: "link_ended" },
  invalid_code: { status: 400, failure: "invalid_code" },
  too_many_links: { status: 409, failure: "too_many_links" },
  account_unnamed: { status: 409, failure: "account_unnamed" },
  not_available: { status: 404, failure: "not_available" },
  rate_limited: { status: 429, failure: "rate_limited" },
};

const IMPORT_REFUSALS: Refusals<CloudImportFailure> = {
  link_ended: { status: 401, failure: "link_ended" },
  unconfirmed: { status: 409, failure: "unconfirmed" },
  not_available: { status: 404, failure: "not_available" },
  invalid_request: { status: 400, failure: "invalid_request" },
  too_large: { status: 413, failure: "too_large" },
  too_many_imports: { status: 409, failure: "too_many_imports" },
  request_changed: { status: 409, failure: "request_changed" },
  rate_limited: { status: 429, failure: "rate_limited" },
};

function refusalOf<F extends string>(refusals: Refusals<F>, status: number, text: string): F | "unavailable" {
  try {
    const { error } = z.object({ error: z.string() }).parse(JSON.parse(text));
    const refusal = Object.hasOwn(refusals, error) ? refusals[error] : undefined;
    if (refusal?.status === status) return refusal.failure;
  } catch {
    // Not Cloud's own answer.
  }
  return "unavailable";
}

async function boundedText(response: Response): Promise<string | null> {
  if (response.body === null) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(chunks).toString("utf8");
    size += value.byteLength;
    if (size > MAX_RESPONSE_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
}

export interface ExchangeRequest {
  readonly code: string;
  readonly proof: string;
  readonly passHash: string;
  readonly name: string;
  readonly platform: "macos" | "windows" | "linux";
  readonly appVersion: string;
}

export interface CloudLinkApi {
  exchange(request: ExchangeRequest, signal: AbortSignal): Promise<CloudLinkCall<z.infer<typeof exchangeSchema>>>;
  confirm(pass: string): Promise<CloudLinkCall<z.infer<typeof confirmSchema>>>;
  status(pass: string): Promise<CloudLinkCall<z.infer<typeof statusSchema>>>;
  end(pass: string): Promise<CloudLinkCall<z.infer<typeof endSchema>>>;
  /** One sending. Repeating it with the same request key never makes a second one. */
  sendImport(
    pass: string,
    request: CloudImportRequest,
    signal: AbortSignal,
  ): Promise<CloudLinkCall<z.infer<typeof importSchema>, CloudImportFailure>>;
  /**
   * Takes a sending back, unless a mission of it was started. `unknown` is no
   * proof that it was not. Asking again gives the same answer.
   */
  withdrawImport(
    pass: string,
    requestKey: string,
    signal: AbortSignal,
  ): Promise<CloudLinkCall<z.infer<typeof withdrawSchema>, CloudImportFailure>>;
}

export function createCloudLinkApi(options: {
  readonly origin: () => string;
  readonly fetch: typeof fetch;
}): CloudLinkApi {
  async function call<T, F extends string>(
    refusals: Refusals<F>,
    operation: string,
    path: string,
    init: { readonly method: "GET" | "POST" | "DELETE"; readonly body?: unknown; readonly pass?: string },
    schema: z.ZodType<T>,
    signal?: AbortSignal,
  ): Promise<CloudLinkCall<T, F | "unavailable">> {
    const limit = AbortSignal.timeout(TIMEOUT_MS);
    let status: number;
    let text: string | null;
    try {
      const response = await options.fetch(`${options.origin()}/api/desktop-link${path}`, {
        method: init.method,
        headers: {
          accept: "application/json",
          ...(init.body !== undefined && { "content-type": "application/json" }),
          ...(init.pass !== undefined && { authorization: `Bearer ${init.pass}` }),
        },
        ...(init.body !== undefined && { body: JSON.stringify(init.body) }),
        credentials: "omit",
        redirect: "error",
        signal: signal ? AbortSignal.any([signal, limit]) : limit,
      });
      status = response.status;
      text = await boundedText(response);
    } catch {
      log.info(`[cloud-link] call=${operation} outcome=unreachable`);
      return { ok: false, failure: "unavailable" };
    }
    if (status !== 200) {
      const failure = refusalOf(refusals, status, text ?? "");
      log.info(`[cloud-link] call=${operation} status=${status} outcome=${failure}`);
      return { ok: false, failure };
    }
    try {
      return { ok: true, value: schema.parse(JSON.parse(text ?? "")) };
    } catch {
      log.warn(`[cloud-link] call=${operation} outcome=off_contract`);
      return { ok: false, failure: "unavailable" };
    }
  }

  return {
    exchange: (request, signal) =>
      call(REFUSALS, "exchange", "/token", { method: "POST", body: request }, exchangeSchema, signal),
    confirm: (pass) => call(REFUSALS, "confirm", "/confirm", { method: "POST", pass }, confirmSchema),
    status: (pass) => call(REFUSALS, "status", "", { method: "GET", pass }, statusSchema),
    end: (pass) => call(REFUSALS, "end", "", { method: "DELETE", pass }, endSchema),
    sendImport: (pass, request, signal) =>
      call(IMPORT_REFUSALS, "import", "/imports", { method: "POST", body: request, pass }, importSchema, signal),
    withdrawImport: (pass, requestKey, signal) =>
      call(IMPORT_REFUSALS, "withdraw", "/imports/withdraw", { method: "POST", body: { requestKey }, pass }, withdrawSchema, signal),
  };
}
