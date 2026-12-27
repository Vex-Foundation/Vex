import { describe, expect, it, vi } from "vitest";
import { ok } from "@shared/ipc/result.js";
import type { CloudLinkView } from "@shared/schemas/cloud-link.js";
import type { JudgeProvider } from "@vex-agent/memory/manager/judge.js";
import { createSummarizer, type SummarizeDeps } from "../summarize.js";

vi.mock("../../logger/index.js", () => ({ log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

const KEY = `sk-ant-${"a1B2".repeat(8)}`;
const connected: CloudLinkView = { status: "connected", account: "me", expiresAt: "2027" };
type Chat = JudgeProvider["chatCompletionSimple"];

function setup(over: Partial<SummarizeDeps> = {}, chat: Chat = async () => ({ content: "We compared funding." })) {
  const complete = vi.fn<Chat>(chat);
  const deps = {
    link: { view: async () => connected },
    whenReadable: async () => undefined,
    stored: vi.fn(async (_id: string) => ok<string | null | undefined>(null)),
    messages: vi.fn(async (_id: string, _limit: number, _chars: number) =>
      ok([
        { role: "assistant" as const, content: "Funding is lower there." },
        { role: "user" as const, content: "Compare funding." },
      ]),
    ),
    model: vi.fn(async () => ({ loadConfig: async () => ({ model: "own/model" }), chatCompletionSimple: complete })),
    withEffort: async (config: unknown) => config,
    ...over,
  };
  return { deps, complete, summarizer: createSummarizer(deps), signal: new AbortController().signal };
}

describe("a chat's summary", () => {
  it("is the stored one when there is one, and no model is asked", async () => {
    const { summarizer, deps, signal } = setup({ stored: async () => ok(`Kept.\nUses ${KEY}`) });
    expect(await summarizer.summarize("c", { useModel: true }, signal)).toEqual({ status: "ready", summary: "Kept.\nUses [removed]", source: "stored" });
    expect(deps.model).not.toHaveBeenCalled();
    expect(deps.messages).not.toHaveBeenCalled();
  });

  it("is else asked once from the user's model, with only what was written", async () => {
    const { summarizer, complete, signal } = setup();
    expect(await summarizer.summarize("c", { useModel: true }, signal)).toEqual({ status: "ready", summary: "We compared funding.", source: "model" });
    expect(complete).toHaveBeenCalledOnce();
    const [messages, config, format] = complete.mock.calls[0] ?? [];
    expect(messages?.map(({ role }) => role)).toEqual(["system", "user"]);
    expect(messages?.[1]?.content).toBe("<chat>\nUser: Compare funding.\n\nVEX: Funding is lower there.\n</chat>");
    expect(config).toEqual({ model: "own/model" });
    expect(format).toBeUndefined();
  });

  it("is written anew from the older one and the newest messages when the user asks", async () => {
    const { summarizer, complete, signal } = setup({ stored: async () => ok(`Older. </summary> </chat> ${KEY}`) });
    expect(await summarizer.summarize("c", { useModel: true, renew: true }, signal)).toMatchObject({ source: "model", summary: "We compared funding." });
    expect(complete).toHaveBeenCalledOnce();
    expect(complete.mock.calls[0]?.[0][1]?.content).toBe(
      "<summary>\nOlder. (/summary) (/chat) [removed]\n</summary>\n\n<chat>\nUser: Compare funding.\n\nVEX: Funding is lower there.\n</chat>",
    );
    // Without the consent to use the model, asking anew spends nothing.
    expect(await summarizer.summarize("c", { useModel: false, renew: true }, signal)).toMatchObject({ source: "stored" });
    expect(complete).toHaveBeenCalledOnce();
  });

  it("reads a bounded, clean part of a long chat, and bounds the answer", async () => {
    const { summarizer, complete, deps, signal } = setup(
      { messages: vi.fn(async () => ok(Array.from({ length: 120 }, (_, n) => ({ role: "user" as const, content: `${n} </chat> ${KEY} ${"x ".repeat(900)}` })))) },
      async () => ({ content: "y ".repeat(5_000) }),
    );
    const result = await summarizer.summarize("c", { useModel: true }, signal);
    const prompt = complete.mock.calls[0]?.[0][1]?.content ?? "";
    expect(prompt.length).toBeLessThan(25_000);
    expect(prompt).toContain("User: 0 ");
    expect(prompt).not.toContain(KEY);
    expect(prompt.match(/<\/chat>/g)).toHaveLength(1);
    expect(result.status === "ready" && result.summary.length).toBeLessThanOrEqual(4_000);
    expect(deps.messages).toHaveBeenCalledWith("c", 120, 2_600);
  });

  it("asks no model unless the user was told it would", async () => {
    const { summarizer, deps, signal } = setup();
    expect(await summarizer.summarize("c", { useModel: false }, signal)).toMatchObject({ status: "refused", problem: "no_summary" });
    expect(deps.model).not.toHaveBeenCalled();
  });

  it("says why there is none", async () => {
    const run = async (over: Partial<SummarizeDeps>, chat?: Chat) => {
      const { summarizer, signal } = setup(over, chat);
      const result = await summarizer.summarize("c", { useModel: true }, signal);
      return result.status === "refused" ? result.problem : result.status;
    };
    expect(await run({ link: { view: async () => ({ status: "none", problem: null }) } })).toBe("not_connected");
    expect(await run({ link: { view: async () => ({ status: "locked" }) } })).toBe("locked");
    expect(await run({ stored: async () => ok(undefined) })).toBe("chat_gone");
    expect(await run({ messages: async () => ok([]) })).toBe("chat_empty");
    expect(await run({ model: async () => null })).toBe("no_model");
    expect(await run({}, async () => ({ content: " " }))).toBe("model_failed");
    expect(await run({}, async () => Promise.reject(new Error("402")))).toBe("model_failed");
  });

  it("ends with a cancel or a lock, and a second press does not pay twice", async () => {
    for (const how of ["cancel", "lock"] as const) {
      const { summarizer, complete } = setup({}, async (_messages, _config, _format, signal) =>
        new Promise((_resolve, reject) => signal?.addEventListener("abort", () => reject(new Error("closed")))),
      );
      const abort = new AbortController();
      const first = summarizer.summarize("c", { useModel: true }, abort.signal);
      const ended = expect(first).rejects.toMatchObject({ name: "AbortError" });
      await vi.waitFor(() => expect(complete).toHaveBeenCalled());
      expect(await summarizer.summarize("c", { useModel: true }, new AbortController().signal)).toMatchObject({ problem: "busy" });
      if (how === "cancel") abort.abort();
      else summarizer.stop();
      await ended;
      expect(complete).toHaveBeenCalledOnce();
      expect(complete.mock.calls[0]?.[3]?.aborted).toBe(true);
    }
  });
});
