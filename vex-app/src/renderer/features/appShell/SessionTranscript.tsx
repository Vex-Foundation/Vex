/**
 * Session transcript surface (stage 8-1 + 8-2b load-older).
 *
 * Pages backward through `useTranscriptInfinite` (newest page first). Renders
 * loading / error / empty / list (`SessionTranscript/TranscriptStates.tsx`).
 * The whole scroll model - the newest user turn anchored at the top with the
 * reply streaming beneath it, reader ownership, tail following at the floor,
 * the jump pill, prepend anchoring and per-session position persistence -
 * lives in `SessionTranscript/useTranscriptScroll.ts`.
 *
 * WHO SCROLLS. Inside the resident shell the transcript is ORDINARY FLOW
 * CONTENT: `SessionPanel`'s scroll body (`[data-vex-conversation-scroll]`) is
 * the scrollport, because it is the only box that can also hold the sticky
 * composer seat. Mounted alone (unit tests) this component's own element
 * scrolls instead. `scrollportOf` in the scroll model resolves which, and the
 * nested-mode geometry lives in `chat-transcript.css`. The one floating
 * surface left - the jump pill - is a ZERO-HEIGHT STICKY SLOT outside the row
 * column's gap, so it neither extends `scrollHeight` nor disturbs the column
 * rhythm in either mode.
 *
 * THE PENDING TURN IS IN FLOW. A turn with nothing to show yet renders as
 * `TurnIsland`'s live row ("Working", with its timer) at the tail of the
 * observed message column (through `StreamingBubble`), exactly like any other
 * row. The retired centred
 * scene was a zero-height sticky slot with a VIEWPORT-TALL child: a zero-height
 * box adds no normal-flow height, but a positively overflowing child still
 * enlarges scrollable overflow, so the bottom-follow write pushed the sticky
 * composer seat up and Chromium's clamp dropped it back when the scene
 * unmounted (owner repro, round-3 QA item 7).
 *
 * Error handling is split: an initial (newest-page) failure shows the
 * transcript error state; an older-page failure keeps the loaded messages and
 * shows the earlier-messages band's failure with its Retry. Content rendering is delegated to
 * `TranscriptMessage` (assistant = safe markdown, others = plain text).
 *
 * S3 entry settle: only rows appended LIVE after the session's first completed
 * render get the one-shot `.vex-entry-settle` print animation. Historical rows
 * (initial load + load-older prepends) enter with a hard cut.
 */

import { useCallback, useMemo, useRef, type JSX } from "react";
import { LineArrowDown } from "../../components/icons/line/index.js";
import type { SessionMessageDto } from "@shared/schemas/messages.js";
import { usePendingApprovals } from "../../lib/api/approvals.js";
import { useIsChatSubmitting } from "../../lib/api/chat.js";
import {
  flattenTranscriptPages,
  useTranscriptInfinite,
} from "../../lib/api/messages.js";
import {
  useSessionLeaseHeld,
  useStreamPreview,
} from "../../stores/streamStore.js";
import { StreamingBubble } from "./StreamingBubble.js";
import {
  settledTurnAnchor,
  useTurnClockStore,
} from "./TurnIsland/turnClock.js";
import { findWorkingAgentEntryKey } from "./agentActivity.js";
import {
  groupTranscriptRows,
  toTranscriptRows,
} from "./transcriptRowModel.js";
import {
  trackSettledIds,
  type SettledIdsTracker,
} from "./SessionTranscript/settledIds.js";
import { useTurnPreview } from "./SessionTranscript/turnPreview.js";
import { TranscriptRows } from "./SessionTranscript/TranscriptRows.js";
import {
  EarlierBand,
  type EarlierBandState,
  TranscriptEmptyState,
  TranscriptErrorState,
  TranscriptLoadingState,
} from "./SessionTranscript/TranscriptStates.js";
import { TurnStatsLine } from "./SessionTranscript/TurnStatsLine.js";
import { useMessageForkActions } from "./SessionTranscript/useMessageForkActions.js";
import { FullAccessConfirmationAfterRefusal } from "../spend/FullAccessSpendGate.js";
import { useTranscriptScroll } from "./SessionTranscript/useTranscriptScroll.js";
import { liveTurnNeedsMark } from "./SessionTranscript/turnMarks.js";
import { useScrollbarVisibility } from "../../lib/useScrollbarVisibility.js";

// Same cadence as ApprovalsRegion — both observers share one query, so this
// adds no IPC load; it only keeps the act-ledger stamps as fresh as the cards.
// Slowed 5s → 60s with the rest: `useMissionUpdateLiveSync` pushes
// `approval_enqueued`, and TanStack invalidation refreshes every observer of
// the shared key, this one included. Fallback only — not deleted.
const PENDING_APPROVALS_REFETCH_MS = 60_000;

export function SessionTranscript({
  sessionId,
}: {
  readonly sessionId: string;
}): JSX.Element {
  const query = useTranscriptInfinite(sessionId);
  const streamPreview = useStreamPreview(sessionId);
  const leaseHeld = useSessionLeaseHeld(sessionId);
  const chatSubmitting = useIsChatSubmitting(sessionId);

  const pages = query.data?.pages;
  const items = useMemo<SessionMessageDto[]>(
    () => (pages === undefined ? [] : flattenTranscriptPages(pages)),
    [pages],
  );
  // One pass that correlates each tool_result row to its call's name, then
  // the S5 act-ledger post-pass: merge outputs into call acts and collapse
  // runs of ≥TOOL_GROUP_MIN_CALLS (6) calls into one group entry.
  const rows = useMemo(
    () => groupTranscriptRows(toTranscriptRows(items)),
    [items],
  );
  const workingAgentEntryKey = findWorkingAgentEntryKey(rows, chatSubmitting);
  // The live row carries Vex's token only when it is the first thing she
  // writes in this turn (docs/design/R3-MINIMAL.md section 6).
  const liveMark = useMemo(() => liveTurnNeedsMark(rows), [rows]);
  // A14/A18 - branch + edit hover keys on prose rows.
  const forkActions = useMessageForkActions({ sessionId, rows });

  // THE LIVE TURN'S CLOCK, kept past the turn (`TurnIsland/turnClock.ts`):
  // when the live frame settles it hands up its clock's reading, filed here
  // under the person's message the turn answered, so the turn's thinking row
  // can say "Thought for 2.8 s". The rows are read through a ref at that
  // moment, so the callback stays stable and the turn's answer row, which
  // may land in the same frame, does not re-create it.
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const recordTurnClock = useTurnClockStore((s) => s.record);
  const onTurnSettled = useCallback(
    (thoughtMs: number, startedAtMs: number) => {
      const anchorId = settledTurnAnchor(rowsRef.current, startedAtMs);
      if (anchorId !== null) recordTurnClock(sessionId, anchorId, thoughtMs);
    },
    [recordTurnClock, sessionId],
  );

  // S5 - pending approvals drive two quiet signals: per-step "Waiting for
  // approval" links (matched by toolCallId) and the live row's freeze.
  // Shares ApprovalsRegion's query key: no new IPC.
  const pendingQuery = usePendingApprovals(sessionId, {
    refetchInterval: PENDING_APPROVALS_REFETCH_MS,
  });
  const pendingApprovals = useMemo<ReadonlyMap<string, string>>(() => {
    const byToolCallId = new Map<string, string>();
    const result = pendingQuery.data;
    if (result === undefined || !result.ok) return byToolCallId;
    for (const approval of result.data) {
      // Defensive status check — listPending should only return pendings.
      if (approval.status !== "pending" || approval.toolCallId === null) continue;
      if (!byToolCallId.has(approval.toolCallId)) {
        byToolCallId.set(approval.toolCallId, approval.id);
      }
    }
    return byToolCallId;
  }, [pendingQuery.data]);
  const hasPendingApproval =
    pendingQuery.data !== undefined &&
    pendingQuery.data.ok &&
    pendingQuery.data.data.length > 0;
  // Render-time bookkeeping (not an effect): the settle class must be present
  // on a live row's FIRST paint or the animation start is visibly late.
  const settledRef = useRef<SettledIdsTracker | null>(null);
  settledRef.current = trackSettledIds(settledRef.current, sessionId, pages);
  const settledIds = settledRef.current?.ids ?? null;
  const newestId = items.at(-1)?.id ?? 0;
  const oldestId = items.at(0)?.id ?? 0;
  const firstPage = pages?.[0];
  const olderError =
    items.length > 0 &&
    ((pages?.some((page) => !page.ok) ?? false) || query.isError);
  // The earlier-messages band (`EarlierBand`): loading while an older page
  // reads, the failure with its Retry, and "Start of the chat" only once the
  // reader paged back to the chat's first message; a single page, or the
  // page cap, says nothing.
  const lastPage = pages?.at(-1);
  const earlierState: EarlierBandState | null = query.isFetchingNextPage
    ? "loading"
    : olderError
      ? "error"
      : (pages?.length ?? 0) > 1 && lastPage !== undefined && lastPage.ok && !lastPage.data.hasMore
        ? "end"
        : null;
  // Retry reads the pages again, the failed one with its own cursor (an
  // infinite query refetches every page it holds).
  const retryEarlier = (): void => {
    void query.refetch();
  };

  const newestVariant = rows.at(-1)?.variant ?? null;
  const newestIsLiveAppend =
    settledIds !== null && newestId !== 0 && !settledIds.has(newestId);

  // THE TURN, not the round (see `turnPreview.ts`). This is what the whole
  // rest of this component means by "a turn is in flight": it opens on the
  // SEND rather than on the first provider delta, and it survives the
  // mid-turn assistant rows a tool call persists. Both the ghost-moment and
  // the scroll-jump reports were the round-scoped value leaking into
  // turn-scoped decisions (the island's mount, the anchor run-out).
  //
  const { preview } = useTurnPreview({
    sessionId,
    preview: streamPreview,
    submitting: chatSubmitting,
  });

  // Preview signature — every VISIBLE preview change, so the pill measurement
  // sees the bubble grow no matter WHICH part of it is growing: streamed text,
  // the tool name, the phase, the island's own live reasoning (its status and
  // active-segment length, which flushes independently of the answer text and
  // expands the island into a panel), and the SETTLED segment count (each
  // settle adds a collapsed stamp row). Omitting reasoning let the surface
  // grow past the fold without ever raising the pill.
  const previewSig =
    preview === null
      ? null
      : `${preview.streamId}:${preview.phase}:${preview.status}:${preview.toolName ?? ""}:${preview.text.length}:${preview.reasoningSegments.length}:${preview.reasoningText.length}:${leaseHeld ? "lease" : ""}`;

  // The newest steering mark. A change is the reader's own words entering a
  // running turn, so the scroll model anchors it at the top exactly as it
  // does a sent user row - the steer is otherwise invisible mid-transcript.
  const steeringSig = useMemo<string | null>(() => {
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      const row = rows[i];
      // `steering` lives on the message row model, not on a tool group, so
      // the `in` check is the narrowing (the union has no shared discriminant
      // that separates the two here).
      if (row !== undefined && "steering" in row && row.steering === true) {
        return String(row.id);
      }
    }
    return null;
  }, [rows]);

  const {
    scrollRef,
    scrollNodeRef,
    scrollNodeEpoch,
    columnRef,
    followMode,
    showLatest,
    jumpToLatest,
  } = useTranscriptScroll({
      sessionId,
      query,
      itemCount: items.length,
      newestId,
      oldestId,
      newestVariant,
      newestIsLiveAppend,
      previewSig,
      steeringSig,
    });

  // macOS-style overlay bar: visible while scrolling, gone ~1s after. The
  // epoch is what binds it when the scroller attaches AFTER the loading branch.
  useScrollbarVisibility(scrollNodeRef, scrollNodeEpoch);

  if (query.isLoading) {
    return <TranscriptLoadingState />;
  }

  // Empty/error copy only when there is also no live preview — otherwise the
  // first streamed reply in a brand-new session would be invisible. A preview
  // falls through to the scroll container below.
  if (items.length === 0 && preview === null) {
    if (query.isError || (firstPage !== undefined && !firstPage.ok)) {
      const message =
        firstPage !== undefined && !firstPage.ok
          ? firstPage.error.message
          : "Unable to load this conversation.";
      return <TranscriptErrorState message={message} />;
    }
    return <TranscriptEmptyState />;
  }

  return (
    // The transcript frame. Standalone it is the flex parent of a scroller;
    // nested under the resident shell `chat-transcript.css` collapses both to
    // ordinary flow so the panel's scroll body owns overflow.
    <div
      data-vex-transcript-frame
      className="relative flex min-h-0 flex-1 flex-col"
    >
      {/* A Branch of a Full-access session waits for the spending limits'
          first confirmation; mounted only once main has refused one. */}
      {forkActions.spendConfirmation !== null ? (
        <FullAccessConfirmationAfterRefusal
          key={forkActions.spendConfirmation.key}
          retry={forkActions.spendConfirmation.retry}
        />
      ) : null}
      <div
        ref={scrollRef}
        data-vex-area="chat-transcript"
        data-state="ready"
        data-vex-follow-mode={followMode}
        // SCROLLBAR (owner visual round 2026-07-30): the scroller spans the
        // full column width so the bar hugs its OUTER edge,
        // `scrollbar-gutter: stable` reserves the track so content never
        // shifts when it appears, and the row padding moved INSIDE (`px-3` on
        // the content wrapper). `.vex-scroll` is the repo's thin treatment.
        className="vex-scroll vex-scroll-overlay flex min-h-0 flex-1 flex-col overflow-y-auto pb-4 [scrollbar-gutter:stable]"
      >
      {/* THE READING COLUMN, re-applied INSIDE the scroller so the native
          scrollbar sits at the panel's right edge. Nesting the column here
          keeps the text measure byte-identical to when the column was the
          scroller; both wrappers size to content, so the outer scroll math is
          unchanged. */}
      {/* The reading column (`.vex-reading-col`, docs/design/R3-MINIMAL.md
          section 6): centred, at most 760, the same column as the docked
          composer below it. Its rows carry their own gaps, VEX Cloud's
          6 / 12 / 16 flow rhythm (`SessionTranscript/flowRhythm.ts`). */}
      <div data-vex-transcript-column="" className="vex-reading-col">
      <div ref={columnRef} data-vex-flow="" className="relative flex flex-col">
        <EarlierBand state={earlierState} onRetry={retryEarlier} />
        <TranscriptRows
          rows={rows}
          sessionId={sessionId}
          settledIds={settledIds}
          pendingApprovals={pendingApprovals}
          workingAgentEntryKey={workingAgentEntryKey}
          forkActions={forkActions}
          live={preview !== null}
          liveThinking={preview?.phase === "streaming" && preview.status === "thinking"}
        />
        {/* A17 — the settled turn's tail wears its usage stats. Mounted only
            between turns; a user-tail (message sent, reply not begun) or a
            live preview means the turn is not settled yet. */}
        {preview === null && rows.length > 0 && newestVariant !== "user" ? (
          <TurnStatsLine sessionId={sessionId} />
        ) : null}
        {preview !== null ? (
          <StreamingBubble
            preview={preview}
            awaitingApproval={hasPendingApproval}
            leaseHeld={leaseHeld}
            turnMark={liveMark}
            onTurnSettled={onTurnSettled}
          />
        ) : null}
        </div>
      {/* The jump to the latest message - offered while the reader is free,
          or while an anchored reply has run past the bottom of the view.
          A ZERO-HEIGHT STICKY SLOT (deepseek ChatView's idiom): it never
          extends `scrollHeight`, so raising the pill cannot itself move the
          floor the pill is measured against. It rides above the sticky
          composer seat by the seat's LIVE height, republished as
          `--vex-composer-height` by the scroll model's ResizeObserver, so a
          growing draft pushes the pill up with it. Mounted ONLY while newer
          content sits below the fold. */}
      {showLatest ? (
        <div data-vex-latest-slot>
          {/* VEX Cloud's `BackToBottom`: a 44 square at the right end of the
              column, raised on the chosen rule, the down arrow in ink, fading
              in over 160 ms. It leaves once the floor is reached; if it held
              the focus, the focus goes on to the draft field rather than to
              the page. */}
          <button
            type="button"
            data-vex-latest-pill
            onClick={(event) => {
              const held = document.activeElement === event.currentTarget;
              jumpToLatest();
              if (held) {
                event.currentTarget
                  .closest("[data-vex-area='session-panel']")
                  ?.querySelector<HTMLTextAreaElement>("[data-vex-area='chat-composer'] textarea")
                  ?.focus({ preventScroll: true });
              }
            }}
            aria-label="Scroll to latest"
            className="vex-latest"
          >
            <LineArrowDown size={20} />
          </button>
        </div>
      ) : null}
      </div>
      </div>
    </div>
  );
}
