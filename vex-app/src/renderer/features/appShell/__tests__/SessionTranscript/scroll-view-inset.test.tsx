/**
 * THE VIEW INSET through the real `SessionTranscript` (the Lighter desk:
 * Kimm's open section over the top of the desk chat). The pure policy is in
 * `scroll-follow.test.ts` ("the view inset"); this suite is the hook's part:
 *
 *  - no provider, no inset: the scrollport carries no padding of its own;
 *  - an inset given before the landing pads the scrollport and lands as
 *    usual (the floor);
 *  - an inset that changes after the landing moves the content with the
 *    view's top: the scroll top changes by exactly the change, in tail and in
 *    free mode, and the mode stays;
 *  - a send under an inset writes the newest turn below it
 *    (`ANCHOR_AIR_PX` + the inset under the scrollport's top), and opening
 *    or closing afterwards never writes it back to the new top.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { QueryClientProvider, type QueryClient } from "@tanstack/react-query";

import { SessionTranscript } from "../../SessionTranscript.js";
import { ANCHOR_AIR_PX } from "../../SessionTranscript/scrollFollow.js";
import { TranscriptViewInsetContext } from "../../SessionTranscript/transcriptViewInset.js";
import {
  SESSION,
  freshClient,
  getScroller,
  installLayout,
  listMock,
  msg,
  page,
  readerScroll,
  resetTranscriptEnv,
  setVex,
  type ScriptedLayout,
} from "./transcript-harness.js";

afterEach(() => {
  vi.restoreAllMocks();
  resetTranscriptEnv();
});

function tree(client: QueryClient, inset: number | null) {
  const transcript = createElement(SessionTranscript, { sessionId: SESSION });
  const scoped = inset === null
    ? transcript
    : createElement(TranscriptViewInsetContext.Provider, { value: inset }, transcript);
  return createElement(QueryClientProvider, { client }, scoped);
}

function layout(scrollHeight: number, clientHeight: number, rows: Record<string, number> = {}): ScriptedLayout {
  const scripted: ScriptedLayout = { scrollHeight, clientHeight, rows: new Map(Object.entries(rows)), writes: 0 };
  installLayout(scripted);
  return scripted;
}

const mode = (container: HTMLElement): string | null =>
  getScroller(container).getAttribute("data-vex-follow-mode");

describe("SessionTranscript under a view inset (the Lighter desk)", () => {
  it("draws no inset where nothing provides one", async () => {
    setVex();
    layout(900, 200);
    listMock.mockResolvedValue(page([msg({ id: 3, role: "user", kind: "text", content: "newest" })], null));
    const client = freshClient();
    const { container } = render(tree(client, null));
    await waitFor(() => expect(screen.getByText("newest")).not.toBeNull());
    expect(getScroller(container).style.paddingTop).toBe("");
    expect(getScroller(container).scrollTop).toBe(700);
  });

  it("pads the scrollport by an inset given at mount and lands at the floor as usual", async () => {
    setVex();
    layout(900, 200);
    listMock.mockResolvedValue(page([msg({ id: 3, role: "user", kind: "text", content: "newest" })], null));
    const client = freshClient();
    const { container } = render(tree(client, 160));
    await waitFor(() => expect(screen.getByText("newest")).not.toBeNull());
    expect(getScroller(container).style.paddingTop).toBe("160px");
    expect(getScroller(container).scrollTop).toBe(700);
    expect(mode(container)).toBe("tail");
  });

  it("moves the content with the view's top when the inset changes: tail and free stay where they were on screen", async () => {
    setVex();
    const geometry = layout(900, 200);
    listMock.mockResolvedValue(page([msg({ id: 3, role: "user", kind: "text", content: "newest" })], null));
    const client = freshClient();
    const view = render(tree(client, 0));
    await waitFor(() => expect(screen.getByText("newest")).not.toBeNull());
    const scroller = getScroller(view.container);
    expect(scroller.scrollTop).toBe(700);

    // Her section opens: the padding grows the content by the inset.
    geometry.scrollHeight = 1060;
    view.rerender(tree(client, 160));
    expect(scroller.style.paddingTop).toBe("160px");
    expect(scroller.scrollTop).toBe(860);
    expect(mode(view.container)).toBe("tail");

    // A free reader keeps their place through a close and an open.
    readerScroll(scroller, 300);
    expect(mode(view.container)).toBe("free");
    geometry.scrollHeight = 900;
    view.rerender(tree(client, 0));
    expect(scroller.style.paddingTop).toBe("");
    expect(scroller.scrollTop).toBe(140);
    expect(mode(view.container)).toBe("free");
    geometry.scrollHeight = 1060;
    view.rerender(tree(client, 160));
    expect(scroller.scrollTop).toBe(300);
    expect(mode(view.container)).toBe("free");
  });

  it("writes a send below the inset, and never back to the new top when her section closes", async () => {
    setVex();
    let sent = false;
    listMock.mockImplementation(() => Promise.resolve(page(
      sent
        ? [
          msg({ id: 3, role: "user", kind: "text", content: "newest" }),
          msg({ id: 4, role: "user", kind: "text", content: "just sent" }),
        ]
        : [msg({ id: 3, role: "user", kind: "text", content: "newest" })],
      null,
    )));
    const geometry = layout(1060, 200, { "3": 260 });
    const client = freshClient();
    const view = render(tree(client, 160));
    await waitFor(() => expect(screen.getByText("newest")).not.toBeNull());
    const scroller = getScroller(view.container);

    sent = true;
    geometry.scrollHeight = 1760;
    geometry.rows.set("4", 860);
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["messages", SESSION] });
    });
    await waitFor(() => expect(screen.getByText("just sent")).not.toBeNull());
    // The sent row sits ANCHOR_AIR_PX under her foot, not under her section.
    expect(scroller.scrollTop).toBe(860 - ANCHOR_AIR_PX - 160);
    expect(mode(view.container)).toBe("anchor");

    // She closes: the padding goes, every row moves up 160 in the content,
    // and the scroll top follows them, so the sent row stays on screen.
    geometry.scrollHeight = 1600;
    geometry.rows.set("3", 100);
    geometry.rows.set("4", 700);
    const writes = geometry.writes;
    view.rerender(tree(client, 0));
    expect(scroller.scrollTop).toBe(860 - ANCHOR_AIR_PX - 160 - 160);
    expect(geometry.writes).toBe(writes + 1);
    expect(mode(view.container)).toBe("anchor");
  });
});
