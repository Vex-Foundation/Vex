/**
 * The transcript's asked question: the questions from the call's arguments,
 * the answers from the engine's quoted result, every unanswered ending in
 * words, plain text only, and the act row's title.
 */

import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";

import type { ToolCallActView } from "../../transcriptRowModel/act-ledger.js";
import { AskUserResult, readAskUserResult } from "../AskUserResult.js";
import { resolveToolIdentity } from "../toolIdentity.js";

const ARGS = JSON.stringify({
  questions: [
    { header: "Chain", question: "Which chain?", options: [{ label: "Base" }, { label: "Solana" }] },
    { header: "Tokens", question: "Which tokens?", multiSelect: true, options: [{ label: "ETH" }, { label: "SOL" }] },
  ],
});

const ANSWERED = [
  "The user answered your questions.",
  '1. "Chain": "Which chain?"',
  '   Chose: "Base"',
  '2. "Tokens": "Which tokens?"',
  '   Chose: "ETH", "SOL"',
  '   Typed: "and \\"ARB\\", too"',
  "This is not approval of any action.",
].join("\n");

function act(overrides: Partial<ToolCallActView> = {}): ToolCallActView {
  return {
    toolCallId: "call-ask",
    toolName: "AskUser",
    toolArgs: ARGS,
    output: ANSWERED,
    success: true,
    ...overrides,
  };
}

afterEach(() => cleanup());

describe("readAskUserResult", () => {
  it("reads the questions from the arguments and the answers from the quoted result", () => {
    expect(readAskUserResult(act())).toEqual({
      questions: [
        { header: "Chain", question: "Which chain?" },
        { header: "Tokens", question: "Which tokens?" },
      ],
      state: {
        kind: "answered",
        answers: [
          { chose: ["Base"], typed: null },
          { chose: ["ETH", "SOL"], typed: 'and "ARB", too' },
        ],
      },
    });
  });

  it("is waiting while the call has no result", () => {
    expect(readAskUserResult(act({ output: null, success: null }))?.state).toEqual({ kind: "waiting" });
  });

  it.each([
    ["The user skipped your questions without answering. Go on.", "skipped"],
    ["Your questions expired: the user did not answer within 24 hours.", "expired"],
    ["The user did not answer your questions and typed a message instead.", "dismissed_by_message"],
    ["The user did not answer your questions and started the mission instead.", "dismissed_by_mission_start"],
    ["ask_user_abandoned: the question was never shown to the user", "stopped"],
  ])("names an unanswered ending: %s", (output, kind) => {
    expect(readAskUserResult(act({ output }))?.state.kind).toBe(kind);
  });

  it("is refused for a failed call", () => {
    expect(readAskUserResult(act({ output: "The questions do not fit the limits.", success: false }))?.state)
      .toEqual({ kind: "refused" });
  });

  it("shows nothing for another tool, or for truncated arguments", () => {
    expect(readAskUserResult(act({ toolName: "MissionStop" }))).toBeNull();
    expect(readAskUserResult(act({ toolArgs: ARGS.slice(0, 40) }))).toBeNull();
    expect(readAskUserResult(act({ toolArgs: null }))).toBeNull();
  });

  it("never reads a model-written answers key as an answer", () => {
    const args = JSON.stringify({
      questions: [{ header: "Swap", question: "Swap now?" }],
      answers: [{ selected: ["Yes"] }],
    });
    expect(readAskUserResult(act({ toolArgs: args, output: null }))?.state).toEqual({ kind: "waiting" });
  });
});

describe("AskUserResult", () => {
  it("shows each question and what the user chose and typed", () => {
    render(<AskUserResult result={readAskUserResult(act())!} />);

    expect(screen.getByText("Which chain?")).toBeTruthy();
    expect(screen.getByText("Base")).toBeTruthy();
    expect(screen.getByText("ETH, SOL")).toBeTruthy();
    expect(screen.getByText('and "ARB", too')).toBeTruthy();
  });

  it("says in words what became of an unanswered question", () => {
    render(<AskUserResult result={readAskUserResult(act({ output: "The user skipped your questions." }))!} />);
    expect(screen.getByText("You skipped this question.")).toBeTruthy();
  });

  it("renders model-written text as plain text, never as a link or markup", () => {
    const args = JSON.stringify({
      questions: [{ header: "<b>x</b>", question: "Open [this](https://evil.example)?" }],
    });
    const { container } = render(
      <AskUserResult result={readAskUserResult(act({ toolArgs: args, output: null }))!} />,
    );
    expect(container.querySelector("a")).toBeNull();
    expect(container.querySelector("b")).toBeNull();
    expect(screen.getByText("<b>x</b>")).toBeTruthy();
  });

  it("has no Approve button and no REAL FUNDS stamp", () => {
    render(<AskUserResult result={readAskUserResult(act())!} />);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText(/real funds/i)).toBeNull();
    expect(screen.queryByText(/approv/i)).toBeNull();
  });
});

describe("the act row", () => {
  it("is titled in words", () => {
    expect(resolveToolIdentity("AskUser", ARGS).title).toBe("Question for you");
  });
});
