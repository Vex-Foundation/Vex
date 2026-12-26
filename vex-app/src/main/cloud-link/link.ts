/**
 * Connecting this computer to a VEX Cloud account, start to finish.
 *
 * The member approves in the browser on this computer; the browser comes
 * back here with a one-time code; VEX then asks "Is this your account?"
 * and only a yes makes the link work. That question is what stops this
 * computer from joining somebody else's account, so nothing may be sent to
 * Cloud under the link before it is answered.
 *
 * Main owns every secret and every address. The renderer sees `CloudLinkView`
 * and may start, answer, cancel or disconnect. No tool, engine host or MCP
 * export may reach this module.
 */

import { createHash, randomBytes } from "node:crypto";
import type { CloudLinkRead, StoredCloudLink } from "../secrets/cloud-link-credential.js";
import type { CloudLinkApi, CloudLinkFailure } from "./api-client.js";
import type { BrowserReturn } from "./browser-return.js";

/** How long the browser has to come back. */
const BROWSER_WAIT_MS = 10 * 60_000;
/** The exchange is repeated while Cloud cannot answer: its code lives 60 s and repeating it is safe. */
const EXCHANGE_TRIES = 4;

export type CloudLinkProblem =
  | CloudLinkFailure
  | "locked"
  | "browser_failed"
  | "timed_out";

export type CloudLinkView =
  | { readonly status: "locked" }
  | { readonly status: "none"; readonly problem: CloudLinkProblem | null }
  /** The browser is open; the member has not come back yet. */
  | { readonly status: "waiting" }
  /** Approved in the browser: is this account yours? */
  | { readonly status: "asking"; readonly account: string }
  | { readonly status: "connected"; readonly account: string; readonly expiresAt: string }
  /** Disconnected here; Cloud has not confirmed it yet. */
  | { readonly status: "ending"; readonly account: string };

export interface CloudLinkDeps {
  readonly api: CloudLinkApi;
  readonly read: () => Promise<CloudLinkRead>;
  readonly write: (link: StoredCloudLink | null) => Promise<void>;
  readonly listen: (state: string, timeoutMs: number) => Promise<BrowserReturn>;
  readonly openBrowser: (url: string) => Promise<void>;
  readonly origin: () => string;
  readonly computer: { readonly platform: "macos" | "windows" | "linux"; readonly appVersion: string };
  readonly wait: (ms: number) => Promise<void>;
}

const PLATFORM_NAMES = { macos: "macOS", windows: "Windows", linux: "Linux" } as const;
const random = (): string => randomBytes(32).toString("base64url");

interface Attempt {
  readonly abort: AbortController;
  back: BrowserReturn | null;
  /** Set once Cloud made the unconfirmed link. */
  approved: { readonly linkId: string; readonly pass: string; readonly account: string } | null;
}

export interface CloudLink {
  view(): Promise<CloudLinkView>;
  /** Opens the browser. Returns once it is open; `view` tells the rest. */
  start(): Promise<CloudLinkView>;
  /** "Is this your account?" */
  answer(mine: boolean): Promise<CloudLinkView>;
  cancel(): Promise<CloudLinkView>;
  disconnect(): Promise<CloudLinkView>;
  /** Asks Cloud whether the link still stands, and finishes an unfinished confirm or disconnect. */
  refresh(): Promise<CloudLinkView>;
  /** The vault was locked, or the app is quitting. */
  stop(): void;
}

export function createCloudLink(deps: CloudLinkDeps): CloudLink {
  let attempt: Attempt | null = null;
  let problem: CloudLinkProblem | null = null;
  let answering = false;
  let tail: Promise<unknown> = Promise.resolve();

  /** Steps that change the saved link take turns, so a late answer cannot undo a newer choice. */
  function inTurn<T>(step: () => Promise<T>): Promise<T> {
    const result = tail.then(step, step);
    tail = result.catch(() => undefined);
    return result;
  }

  const none = (why: CloudLinkProblem | null = null): CloudLinkView => {
    problem = why;
    return { status: "none", problem: why };
  };

  async function view(): Promise<CloudLinkView> {
    const stored = await deps.read();
    if (stored.kind === "locked") return { status: "locked" };
    if (attempt?.approved) return { status: "asking", account: attempt.approved.account };
    if (attempt || answering) return { status: "waiting" };
    if (stored.kind === "none") return { status: "none", problem };
    const { link } = stored;
    if (link.status === "ending") return { status: "ending", account: link.account };
    if (link.status === "confirming") return { status: "none", problem };
    return { status: "connected", account: link.account, expiresAt: link.expiresAt };
  }

  /** Ends an attempt without a link; an unconfirmed link Cloud made is ended too, or dies in minutes. */
  function drop(ended: Attempt): void {
    if (attempt === ended) attempt = null;
    ended.abort.abort();
    ended.back?.close();
    if (ended.approved) void deps.api.end(ended.approved.pass);
  }

  /** From the browser's return to the question. */
  async function finish(current: Attempt, back: BrowserReturn, proof: string): Promise<void> {
    const code = await back.code;
    if (attempt !== current) return;
    if (code === null) {
      drop(current);
      problem = "timed_out";
      return;
    }
    const pass = `vxd_${random()}`;
    const request = {
      code,
      proof,
      passHash: createHash("sha256").update(pass).digest("hex"),
      name: `VEX on ${PLATFORM_NAMES[deps.computer.platform]}`,
      ...deps.computer,
    };
    let result = await deps.api.exchange(request, current.abort.signal);
    for (let n = 1; n < EXCHANGE_TRIES && !result.ok && result.failure === "unavailable"; n++) {
      if (current.abort.signal.aborted) return;
      await deps.wait(1_000 * n);
      if (current.abort.signal.aborted) return;
      result = await deps.api.exchange(request, current.abort.signal);
    }
    const account = result.ok ? (result.value.account.email ?? result.value.account.wallet) : null;
    if (attempt !== current) {
      // Cancelled while Cloud was answering.
      if (result.ok) void deps.api.end(pass);
      return;
    }
    if (!result.ok || account === null) {
      drop(current);
      problem = result.ok ? "account_unnamed" : result.failure;
      return;
    }
    current.approved = { linkId: result.value.linkId, pass, account };
  }

  async function start(): Promise<CloudLinkView> {
    const now = await refresh();
    // A saved link Cloud has not settled yet comes first: starting over would forget it.
    if (now.status !== "none" || (await deps.read()).kind === "link") return now;
    problem = null;
    const current: Attempt = { abort: new AbortController(), back: null, approved: null };
    attempt = current;
    const [proof, state] = [random(), random()];
    try {
      const back = await deps.listen(state, BROWSER_WAIT_MS);
      current.back = back;
      if (attempt !== current) {
        back.close();
        return view();
      }
      const url = new URL("/app/link-desktop", deps.origin());
      url.searchParams.set("challenge", createHash("sha256").update(proof).digest("base64url"));
      url.searchParams.set("state", state);
      url.searchParams.set("port", String(back.port));
      await deps.openBrowser(url.href);
      void finish(current, back, proof).catch(() => {
        if (attempt === current) {
          drop(current);
          problem = "unavailable";
        }
      });
    } catch {
      drop(current);
      return none("browser_failed");
    }
    return view();
  }

  async function answer(mine: boolean): Promise<CloudLinkView> {
    const current = attempt;
    if (!current?.approved || answering) return view();
    if (!mine) {
      drop(current);
      return none();
    }
    answering = true;
    let settled: CloudLinkView | null = null;
    try {
      const { linkId, pass, account } = current.approved;
      const link = { linkId, pass, account, expiresAt: new Date().toISOString() };
      try {
        await deps.write({ ...link, status: "confirming" });
      } catch {
        drop(current);
        return none("locked");
      }
      attempt = null;
      settled = await settleConfirm({ ...link, status: "confirming" });
    } finally {
      answering = false;
    }
    return settled.status === "none" ? settled : view();
  }

  /** Confirms a saved link. Repeating it is safe, so an unknown answer is asked again on the next refresh. */
  async function settleConfirm(link: StoredCloudLink): Promise<CloudLinkView> {
    const result = await deps.api.confirm(link.pass);
    if (result.ok) {
      problem = null;
      await deps.write({ ...link, status: "active", expiresAt: result.value.expiresAt });
      return view();
    }
    if (result.failure === "unavailable" || result.failure === "rate_limited") return none(result.failure);
    await deps.write(null);
    if (result.failure !== "link_ended") void deps.api.end(link.pass);
    return none(result.failure);
  }

  async function settleEnd(link: StoredCloudLink): Promise<CloudLinkView> {
    const result = await deps.api.end(link.pass);
    if (result.ok || result.failure === "link_ended") {
      await deps.write(null);
      return none();
    }
    return { status: "ending", account: link.account };
  }

  async function refresh(): Promise<CloudLinkView> {
    if (attempt || answering) return view();
    const stored = await deps.read();
    if (stored.kind !== "link") return view();
    const { link } = stored;
    if (link.status === "ending") return settleEnd(link);
    if (link.status === "confirming") return settleConfirm(link);
    const result = await deps.api.status(link.pass);
    if (!result.ok && result.failure === "link_ended") {
      await deps.write(null);
      return none("link_ended");
    }
    return view();
  }

  async function disconnect(): Promise<CloudLinkView> {
    const stored = await deps.read();
    if (stored.kind !== "link") return view();
    const link = { ...stored.link, status: "ending" as const };
    // Saved first: from here this app never uses the link again, whatever Cloud answers.
    await deps.write(link);
    return settleEnd(link);
  }

  return {
    view,
    start: () => inTurn(start),
    answer: (mine) => inTurn(() => answer(mine)),
    refresh: () => inTurn(refresh),
    disconnect: () => inTurn(disconnect),
    async cancel() {
      if (attempt) drop(attempt);
      problem = null;
      return view();
    },
    stop() {
      if (attempt) drop(attempt);
    },
  };
}
