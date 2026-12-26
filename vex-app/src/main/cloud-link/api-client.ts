/**
 * The four requests VEX Desktop makes to VEX Cloud about its own link.
 *
 * The pass travels only in the `Authorization` header, to the one built-in
 * origin, with no cookies and no redirects. Answers are read under a size
 * and time limit. Only Cloud's own `link_ended` means the link is over: a
 * 404, a 5xx, a proxy's page or no answer at all is `unavailable`, so a bad
 * network never makes the app forget a working link.
 */

import type { CloudLinkProblem } from "@shared/schemas/cloud-link.js";
import { z } from "zod";
import { log } from "../logger/index.js";

const TIMEOUT_MS = 15_000;
const MAX_RESPONSE_BYTES = 16 * 1024;

export type CloudLinkFailure = Exclude<CloudLinkProblem, "locked" | "browser_failed" | "timed_out">;

export type CloudLinkCall<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly failure: CloudLinkFailure };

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

/** Cloud's refusals by name, each with the status it must come with. */
const REFUSALS: Readonly<Record<string, { readonly status: number; readonly failure: CloudLinkFailure }>> = {
  link_ended: { status: 401, failure: "link_ended" },
  invalid_code: { status: 400, failure: "invalid_code" },
  too_many_links: { status: 409, failure: "too_many_links" },
  account_unnamed: { status: 409, failure: "account_unnamed" },
  not_available: { status: 404, failure: "not_available" },
  rate_limited: { status: 429, failure: "rate_limited" },
};

function refusalOf(status: number, text: string): CloudLinkFailure {
  try {
    const { error } = z.object({ error: z.string() }).parse(JSON.parse(text));
    const refusal = Object.hasOwn(REFUSALS, error) ? REFUSALS[error] : undefined;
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
}

export function createCloudLinkApi(options: {
  readonly origin: () => string;
  readonly fetch: typeof fetch;
}): CloudLinkApi {
  async function call<T>(
    operation: string,
    path: string,
    init: { readonly method: "GET" | "POST" | "DELETE"; readonly body?: unknown; readonly pass?: string },
    schema: z.ZodType<T>,
    signal?: AbortSignal,
  ): Promise<CloudLinkCall<T>> {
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
      const failure = refusalOf(status, text ?? "");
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
      call("exchange", "/token", { method: "POST", body: request }, exchangeSchema, signal),
    confirm: (pass) => call("confirm", "/confirm", { method: "POST", pass }, confirmSchema),
    status: (pass) => call("status", "", { method: "GET", pass }, statusSchema),
    end: (pass) => call("end", "", { method: "DELETE", pass }, endSchema),
  };
}
