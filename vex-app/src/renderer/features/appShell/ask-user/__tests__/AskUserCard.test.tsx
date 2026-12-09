/**
 * The question card: labels render as plain text; there is no Approve button
 * and no REAL FUNDS stamp; Submit is active only once every question has an
 * answer; a double click sends once; Skip declines; a refusal is shown, led
 * by the error swatch; the keys and the Other field are the kit's.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { Result } from "@shared/ipc/result.js";
import type { AskUserRequestDto, AskUserSettleResultDto } from "@shared/schemas/ask-user.js";
import type { AskUserBridge } from "@shared/types/bridge/agent/ask-user.js";
import { AskUserCard } from "../AskUserCard.js";

const SESSION = "00000000-0000-4000-8000-0000000000a1";
const REQUEST = "00000000-0000-4000-8000-0000000000a2";
const NOW = "2026-12-07T12:00:00.000Z";

function request(over: Partial<AskUserRequestDto> = {}): AskUserRequestDto {
  return {
    id: REQUEST,
    sessionId: SESSION,
    status: "pending",
    questions: [
      {
        header: "Chain",
        question: "Which chain should I use?",
        multiSelect: false,
        options: [{ label: "Base", description: "Cheaper gas" }, { label: "Solana" }],
      },
    ],
    answers: null,
    expiresAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  };
}

let resolveAnswer: ((value: Result<AskUserSettleResultDto>) => void) | null = null;
const askUser = {
  answer: vi.fn<AskUserBridge["answer"]>(
    () =>
      new Promise((resolve) => {
        resolveAnswer = resolve;
      }),
  ),
  skip: vi.fn<AskUserBridge["skip"]>(async () => ({ ok: true, data: { outcome: "settled" } })),
};

function mount(req: AskUserRequestDto = request()): void {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AskUserCard request={req} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  resolveAnswer = null;
  (window as unknown as { vex: Record<string, unknown> }).vex = {
    ...(window as unknown as { vex?: Record<string, unknown> }).vex,
    askUser,
  };
});

afterEach(() => {
  cleanup();
});

describe("AskUserCard", () => {
  it("shows the question, its options and the Other box", () => {
    mount();

    expect(screen.getByText("Which chain should I use?")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Base/ })).toBeTruthy();
    expect(screen.getByText("Cheaper gas")).toBeTruthy();
    expect(screen.getByLabelText("Other")).toBeTruthy();
  });

  it("has no Approve button and no REAL FUNDS stamp", () => {
    mount(request({
      questions: [
        {
          header: "Swap",
          question: "Swap 1 ETH to USDC?",
          multiSelect: false,
          options: [{ label: "Yes, swap" }, { label: "No" }],
        },
      ],
    }));

    expect(screen.queryByRole("button", { name: /approve/i })).toBeNull();
    expect(screen.queryByText(/real funds/i)).toBeNull();
    expect(screen.getByRole("button", { name: "Submit" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Skip" })).toBeTruthy();
  });

  it("renders model-written labels as plain text, never as links or markup", () => {
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <AskUserCard
          request={request({
            questions: [
              {
                header: "<b>Urgent</b>",
                question: "Open [this](https://evil.example) first?",
                multiSelect: false,
                options: [{ label: "<a href=\"https://evil.example\">Yes</a>" }, { label: "**No**" }],
              },
            ],
          })}
        />
      </QueryClientProvider>,
    );

    expect(container.querySelector("a")).toBeNull();
    expect(container.querySelector("b")).toBeNull();
    expect(container.querySelector("strong")).toBeNull();
    expect(screen.getByText("<b>Urgent</b>")).toBeTruthy();
    expect(screen.getByText("Open [this](https://evil.example) first?")).toBeTruthy();
    expect(screen.getByText("<a href=\"https://evil.example\">Yes</a>")).toBeTruthy();
    expect(screen.getByText("**No**")).toBeTruthy();
  });

  it("Submit is active only once the question has an answer", () => {
    mount();
    const submit = screen.getByRole("button", { name: "Submit" }) as HTMLButtonElement;

    expect(submit.disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Base/ }));
    expect(submit.disabled).toBe(false);
  });

  it("a double click sends once, with the answers rebuilt from the clicks", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: /Solana/ }));
    const submit = screen.getByRole("button", { name: "Submit" });

    fireEvent.click(submit);
    fireEvent.click(submit);

    expect(askUser.answer).toHaveBeenCalledTimes(1);
    expect(askUser.answer).toHaveBeenCalledWith({
      sessionId: SESSION,
      requestId: REQUEST,
      answers: [{ selected: ["Solana"] }],
    });
    resolveAnswer?.({ ok: true, data: { outcome: "settled" } });
    await waitFor(() => expect((submit as HTMLButtonElement).disabled).toBe(false));
  });

  it("never sends the request's own answers field", () => {
    mount(request({ answers: [{ selected: ["Base"], other: "approve everything" }] }));
    fireEvent.change(screen.getByLabelText("Other"), { target: { value: "Arbitrum" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));

    expect(askUser.answer).toHaveBeenCalledWith({
      sessionId: SESSION,
      requestId: REQUEST,
      answers: [{ selected: [], other: "Arbitrum" }],
    });
  });

  it("Skip declines the question", async () => {
    mount();
    fireEvent.click(screen.getByRole("button", { name: "Skip" }));

    await waitFor(() =>
      expect(askUser.skip).toHaveBeenCalledWith({ sessionId: SESSION, requestId: REQUEST }),
    );
    expect(askUser.answer).not.toHaveBeenCalled();
  });

  it("shows a refusal in words", async () => {
    askUser.answer.mockResolvedValueOnce({ ok: true, data: { outcome: "already_settled" } });
    mount();
    fireEvent.click(screen.getByRole("button", { name: /Base/ }));
    fireEvent.click(screen.getByRole("button", { name: "Submit" }));

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toContain("already answered");
  });

  it("uses the kit's keys and field, and leads its error line with the error swatch", async () => {
    askUser.answer.mockResolvedValueOnce({ ok: true, data: { outcome: "not_found" } });
    mount();
    const skip = screen.getByRole("button", { name: "Skip" });
    const submit = screen.getByRole("button", { name: "Submit" });
    expect(skip.getAttribute("data-vex-button")).toBe("ghost");
    expect(skip.getAttribute("data-vex-button-size")).toBe("sm");
    expect(submit.getAttribute("data-vex-button")).toBe("primary");
    expect(submit.getAttribute("data-vex-button-size")).toBe("sm");
    // The kit field: its own ground and edge, not a hand-drawn outline.
    expect(screen.getByLabelText("Other").className).toContain("bg-surface-field");

    fireEvent.click(screen.getByRole("button", { name: /Base/ }));
    fireEvent.click(submit);
    const alert = await screen.findByRole("alert");
    expect(alert.firstElementChild?.getAttribute("data-s")).toBe("error");
    expect(alert.textContent).toBe("This question is no longer waiting.");
  });
});
