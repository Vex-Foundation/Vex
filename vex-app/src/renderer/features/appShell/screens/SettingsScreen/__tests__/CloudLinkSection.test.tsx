// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CloudLinkView } from "@shared/schemas/cloud-link.js";
import { CloudLinkSection } from "../CloudLinkSection.js";

const ACCOUNT = "a.very.long.name.that.must.be.shown.in.full@mail.example.com";
const EXPIRES = "2027-12-26T12:00:00.000Z";
const NONE: CloudLinkView = { status: "none", problem: null };

/** Main, holding one view; each call may move it. */
function open(first: CloudLinkView, moves: Partial<Record<"start" | "cancel" | "disconnect", CloudLinkView>> = {}) {
  let view = first;
  const answer = (next?: CloudLinkView) => vi.fn(async () => ({ ok: true as const, data: (view = next ?? view) }));
  const cloudLink = {
    view: answer(),
    refresh: answer(),
    start: answer(moves.start),
    cancel: answer(moves.cancel),
    disconnect: answer(moves.disconnect),
    answer: vi.fn(async ({ mine }: { mine: boolean }) => ({
      ok: true as const,
      data: (view = mine ? { status: "connected", account: ACCOUNT, expiresAt: EXPIRES } : NONE),
    })),
  };
  Object.defineProperty(window, "vex", { configurable: true, value: { cloudLink } });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CloudLinkSection />
    </QueryClientProvider>,
  );
  return { ...cloudLink, move: (next: CloudLinkView) => (view = next) };
}

const press = async (name: string) => fireEvent.click(await screen.findByRole("button", { name }));

afterEach(cleanup);

describe("Settings > VEX Cloud", () => {
  it("connects only from a click, waits for the browser, then asks about the full account", async () => {
    const main = open(NONE, { start: { status: "waiting" } });
    await screen.findByRole("button", { name: "Connect" });
    expect(main.start).not.toHaveBeenCalled();
    await press("Connect");
    await screen.findByText("Waiting for your browser");
    main.move({ status: "asking", account: ACCOUNT });
    await screen.findByText("Is this your account?", {}, { timeout: 3_000 });
    expect(screen.getByText(ACCOUNT)).toBeTruthy();
    await press("Yes, connect");
    await screen.findByText("Connected to");
    expect(main.answer).toHaveBeenCalledWith({ mine: true });
    expect(screen.getByText(/December 26, 2027/)).toBeTruthy();
  });

  it("no leaves the computer not connected", async () => {
    const main = open({ status: "asking", account: ACCOUNT });
    await press("No");
    await screen.findByRole("button", { name: "Connect" });
    expect(main.answer).toHaveBeenCalledWith({ mine: false });
  });

  it("cancels a wait, and disconnects", async () => {
    open({ status: "waiting" }, { cancel: NONE });
    await press("Cancel");
    await screen.findByRole("button", { name: "Connect" });
    cleanup();
    const main = open(
      { status: "connected", account: ACCOUNT, expiresAt: EXPIRES },
      { disconnect: { status: "ending", account: ACCOUNT } },
    );
    await press("Disconnect");
    await screen.findByText("Disconnected on this computer");
    expect(main.disconnect).toHaveBeenCalledOnce();
  });

  it("notices, on coming back to Vex, that the link was ended in VEX Cloud", async () => {
    const main = open({ status: "connected", account: ACCOUNT, expiresAt: EXPIRES });
    await screen.findByText("Connected to");
    main.move({ status: "none", problem: "link_ended" });
    fireEvent.focus(window);
    await screen.findByText(/no longer connected/);
  });

  it("says what went wrong, and what a locked Vex needs", async () => {
    open({ status: "none", problem: "too_many_links" });
    await screen.findByText(/Disconnect one in VEX Cloud/);
    cleanup();
    open({ status: "locked" });
    await screen.findByText("Unlock Vex to connect this computer.");
    await waitFor(() => expect(screen.queryByRole("button")).toBeNull());
  });
});
