/**
 * Settings > VEX Cloud > Send to VEX Cloud: choose, check, send.
 *
 * Every pick and every changed word lives in this component and goes when it
 * closes. A refusal changes neither: the user mends what is marked and sends
 * again. Nothing is sent, summarized or opened without a press.
 */

import { useEffect, useRef, useState, type JSX, type KeyboardEvent, type ReactNode } from "react";
import type { CloudSendProblem, CloudSendRefused, CloudSendResult } from "@shared/schemas/cloud-send.js";
import { Button } from "../../../../../components/ui/button.js";
import { EmptyBlock } from "../../../../../components/ui/empty-block.js";
import { ErrorCallout } from "../../../../../components/ui/error-callout.js";
import { useLiveAnnouncer } from "../../../../../components/ui/live-region.js";
import { useCloudSendOptions, useOpenCloudReview, useSendToCloud } from "../../../../../lib/api/cloud-send.js";
import { CoverRows, PageLoading } from "../../PageLoading.js";
import { mark, NO_CHOICES, pickedGroups, picksOf } from "./choices.js";
import { CHOOSE, deletedLine, holdLine, KIND_LABELS, PREVIEW, SENT, sendKey, sentLine } from "./copy.js";
import { SendChoose } from "./SendChoose.js";
import { SendPreview } from "./SendPreview.js";

type Sent = Extract<CloudSendResult, { status: "sent" }>;

/** What went wrong with a sending, as the user reads it. */
type Refusal = Pick<CloudSendRefused, "message" | "items">;

const LINK_CHANGED: ReadonlySet<CloudSendProblem> = new Set(["locked", "not_connected", "link_ended", "stopped", "unconfirmed"]);

const day = (iso: string): string =>
  new Date(iso).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric" });

export function CloudSend({
  onClose,
  onRecheck,
  onStopped,
}: {
  readonly onClose: () => void;
  /** The link may have changed: read it again. */
  readonly onRecheck: () => void;
  /** The link ended during a sending, and this view may be gone before the user reads why. */
  readonly onStopped: (message: string) => void;
}): JSX.Element {
  const options = useCloudSendOptions(true);
  const sending = useSendToCloud();
  const { announce, region } = useLiveAnnouncer();
  const [choices, setChoices] = useState(NO_CHOICES);
  const [step, setStep] = useState<"choose" | "preview">("choose");
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  /** Set at the press, before React draws the held key. */
  const pressed = useRef(false);

  const answer = options.data;
  const groups = answer?.ok && answer.data.status === "ready" ? answer.data.groups : null;
  const unread = answer?.ok && answer.data.status === "refused" ? answer.data : null;
  const picked = pickedGroups(choices, groups ?? []);
  const items = picked.flatMap((group) => group.items);
  const hold = holdLine(items.length, items.flatMap(({ need }) => need ?? []));

  const relink = (problem: CloudSendProblem): void => {
    if (LINK_CHANGED.has(problem)) onRecheck();
  };
  const unreadProblem = unread?.problem ?? null;
  useEffect(() => {
    if (unreadProblem !== null && LINK_CHANGED.has(unreadProblem)) onRecheck();
  }, [unreadProblem, onRecheck]);

  const refuse = (next: Refusal): void => {
    setRefusal(next);
    announce("error", next.message);
  };
  const send = async (): Promise<void> => {
    if (pressed.current || hold !== null) return;
    pressed.current = true;
    setRefusal(null);
    try {
      const result = await sending.mutateAsync({ picks: picksOf(picked) });
      if (!result.ok) refuse({ message: PREVIEW.unclear, items: [] });
      else if (result.data.status === "sent") setSent(result.data);
      else {
        const refused = result.data;
        if (refused.problem === "stopped") onStopped(refused.message);
        refuse(refused);
        // Mended where the items are chosen; anything else is tried again from here.
        if (refused.items.length > 0) {
          setChoices((now) => mark(now, refused.items));
          setStep("choose");
        }
      }
    } catch {
      refuse({ message: PREVIEW.unclear, items: [] });
    } finally {
      pressed.current = false;
    }
  };

  const go = (to: "choose" | "preview"): void => {
    setRefusal(null);
    setStep(to);
  };
  const back = (): void => {
    if (pressed.current) return;
    if (sent === null && step === "preview" && groups !== null) go("choose");
    else onClose();
  };
  // Escape takes one step back here; the page behind closes only from the first one.
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    event.preventDefault();
    if (!(event.target instanceof HTMLTextAreaElement)) back();
  };

  return (
    <div className="vex-send" data-vex-cloud-send={sent !== null ? "sent" : groups === null ? "waiting" : step} onKeyDown={onKeyDown}>
      {region}
      {sent !== null ? (
        <SentStep sent={sent} onDone={onClose} onProblem={relink} announce={(message) => announce("error", message)} />
      ) : groups === null ? (
        <Step key="choose" title={CHOOSE.title} lead={null}>
          {options.isFetching ? (
            <PageLoading label={CHOOSE.loading}>
              <CoverRows rows={4} />
            </PageLoading>
          ) : (
            <EmptyBlock
              state="error"
              title={unread?.message ?? CHOOSE.unavailable}
              action={{ label: CHOOSE.retry, onClick: () => void options.refetch() }}
            />
          )}
          <Bar>
            <Button variant="quiet" onClick={onClose}>
              {CHOOSE.cancel}
            </Button>
          </Bar>
        </Step>
      ) : groups.every((group) => group.items.length === 0) ? (
        <Step key="choose" title={CHOOSE.title} lead={null}>
          <EmptyBlock title={CHOOSE.empty} detail={CHOOSE.emptyDetail} />
          <Bar>
            <Button variant="quiet" onClick={onClose}>
              {CHOOSE.cancel}
            </Button>
          </Bar>
        </Step>
      ) : step === "choose" ? (
        <Step key="choose" title={CHOOSE.title} lead={CHOOSE.lead}>
          <Refused refusal={refusal} />
          <SendChoose groups={groups} choices={choices} setChoices={setChoices} onSummary={announce} onLinkProblem={relink} />
          <Bar why={hold}>
            <Button variant="quiet" onClick={onClose}>
              {CHOOSE.cancel}
            </Button>
            <Button disabled={hold !== null} aria-describedby={WHY_ID} onClick={() => go("preview")}>
              {CHOOSE.next}
            </Button>
          </Bar>
        </Step>
      ) : (
        <Step key="preview" title={PREVIEW.title} lead={PREVIEW.lead}>
          <Refused refusal={refusal} />
          <SendPreview picked={picked} />
          <Bar why={hold}>
            <Button variant="quiet" disabled={sending.isPending} onClick={back}>
              {PREVIEW.back}
            </Button>
            {/* Held by `aria-disabled` while it sends, so the key keeps the focus. */}
            <Button disabled={hold !== null} aria-disabled={sending.isPending} aria-describedby={WHY_ID} onClick={() => void send()}>
              {sending.isPending ? PREVIEW.sending : sendKey(items.length)}
            </Button>
          </Bar>
        </Step>
      )}
    </div>
  );
}

function SentStep({
  sent,
  onDone,
  onProblem,
  announce,
}: {
  readonly sent: Sent;
  readonly onDone: () => void;
  readonly onProblem: (problem: CloudSendProblem) => void;
  readonly announce: (message: string) => void;
}): JSX.Element {
  const review = useOpenCloudReview();
  const answer = review.data;
  const opened = answer === undefined ? sent.opened : answer.ok && answer.data.status === "opened";
  const failure =
    review.isPending || (answer === undefined && !review.isError)
      ? null
      : answer?.ok
        ? answer.data.status === "refused"
          ? answer.data.message
          : null
        : SENT.openFailed;
  const open = async (): Promise<void> => {
    const result = await review.mutateAsync().catch(() => null);
    if (result?.ok && result.data.status === "opened") return;
    const refused = result?.ok && result.data.status === "refused" ? result.data : null;
    announce(refused?.message ?? SENT.openFailed);
    if (refused !== null) onProblem(refused.problem);
  };
  return (
    <Step title={SENT.title} lead={sentLine(sent.count)}>
      <ul className="vex-send__facts">
        <li>{SENT.next}</li>
        <li>{deletedLine(day(sent.expiresAt))}</li>
        <li>{opened ? SENT.opened : SENT.notOpened}</li>
      </ul>
      {failure === null ? null : <ErrorCallout compact title={failure} />}
      <Bar>
        <Button variant="quiet" onClick={onDone}>
          {SENT.done}
        </Button>
        <Button aria-disabled={review.isPending} onClick={() => (review.isPending ? undefined : void open())}>
          {review.isPending ? SENT.opening : SENT.review}
        </Button>
      </Bar>
    </Step>
  );
}

/** One step: its name takes the focus when it opens, and its lead is read with it. */
function Step({
  title,
  lead,
  children,
}: {
  readonly title: string;
  readonly lead: string | null;
  readonly children: ReactNode;
}): JSX.Element {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <>
      <header>
        <h2 ref={heading} tabIndex={-1} className="vex-send__title" aria-describedby={lead === null ? undefined : LEAD_ID}>
          {title}
        </h2>
        {lead === null ? null : (
          <p id={LEAD_ID} className="vex-set__lead">
            {lead}
          </p>
        )}
      </header>
      {children}
    </>
  );
}

const LEAD_ID = "vex-send-lead";
const WHY_ID = "vex-send-why";

/** Brought into sight when it appears: the keys that caused it may be far down the list. */
function Refused({ refusal }: { readonly refusal: Refusal | null }): JSX.Element | null {
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (refusal !== null) place.current?.scrollIntoView?.({ block: "nearest" });
  }, [refusal]);
  if (refusal === null) return null;
  return (
    <div ref={place} className="vex-send__refused" data-vex-send-refused>
      <ErrorCallout
        title={refusal.message}
        hint={
          refusal.items.length === 0 ? null : (
            <ul className="vex-send__wrong">
              {refusal.items.map(({ kind, id, label, reason }) => (
                <li key={`${kind}:${id}`}>
                  {label ?? KIND_LABELS[kind]}: {reason}
                </li>
              ))}
            </ul>
          )
        }
      />
    </div>
  );
}

/** The step's keys, kept in sight under a long list, and why the blue one is held. */
function Bar({ why = null, children }: { readonly why?: string | null; readonly children: ReactNode }): JSX.Element {
  return (
    <div className="vex-send__bar">
      <p id={WHY_ID} className="vex-send__why">
        {why}
      </p>
      <div className="vex-send__keys">{children}</div>
    </div>
  );
}
