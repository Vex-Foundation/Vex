/**
 * The dialog behind "Continue in VEX Cloud": what goes and what stays, the
 * summary to read and change, then one press that sends it and opens the chat
 * in the browser.
 *
 * Nothing goes without that press, and the user's model is asked only by a
 * press that names its cost. A chat that can still act by itself keeps doing
 * so here, so the dialog says that, and how to stop it, before it is sent.
 * Everything typed lives here and goes when the dialog closes.
 */

import { useCallback, useEffect, useId, useRef, useState, type JSX } from "react";
import type { CloudSendOption, CloudSendProblem, CloudSendResult, CloudSendSummaryResult } from "@shared/schemas/cloud-send.js";
import type { AbortableInvocation } from "@shared/types/bridge/common.js";
import { Button } from "../../components/ui/button.js";
import {
  Dialog,
  DialogBody,
  DialogConsequence,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../components/ui/dialog.js";
import { ErrorCallout } from "../../components/ui/error-callout.js";
import { useLiveAnnouncer, type AnnouncementSeverity } from "../../components/ui/live-region.js";
import { summarizeChatForCloud, useCloudChat, useContinueInCloud, useOpenContinuedChat } from "../../lib/api/cloud-send.js";
import { useCloudLink } from "../../lib/api/cloud-link.js";
import { useRuntimeState } from "../../lib/api/runtime.js";
import { useUiStore } from "../../stores/uiStore.js";
import { accountLine, CONTINUE, CONTINUED, expiryLine, NOTE, stillHereLine } from "./cloud-continue-copy.js";
import { sentWords } from "./screens/SettingsScreen/cloud-send/choices.js";
import { WordsBox } from "./screens/SettingsScreen/cloud-send/SendWords.js";

type Sent = Extract<CloudSendResult, { status: "sent" }>;
type Announce = (severity: AnnouncementSeverity, message: string) => void;
interface Refusal {
  readonly message: string;
  readonly problem: CloudSendProblem | null;
}

/** Mended in Settings > VEX Cloud. */
const LINK: ReadonlySet<CloudSendProblem> = new Set(["not_connected", "link_ended", "unconfirmed"]);
const mendedInSettings = (problem: CloudSendProblem | null): boolean => problem !== null && LINK.has(problem);

const day = (iso: string): string =>
  new Date(iso).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric" });

export function CloudContinueDialog({
  sessionId,
  open,
  onClose,
}: {
  readonly sessionId: string;
  readonly open: boolean;
  readonly onClose: () => void;
}): JSX.Element {
  /** While it sends, the answer must have a place to be read. */
  const sending = useRef(false);
  const close = useCallback((): void => {
    if (!sending.current) onClose();
  }, [onClose]);
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : close())}>
      {/* A click beside it must not take the text the user wrote. */}
      <DialogContent backdrop="none" closeOnBackdropClick={false} data-vex-cloud-continue="">
        {open ? <Steps sessionId={sessionId} sending={sending} onClose={close} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function Steps({
  sessionId,
  sending,
  onClose,
}: {
  readonly sessionId: string;
  readonly sending: { current: boolean };
  readonly onClose: () => void;
}): JSX.Element {
  const chat = useCloudChat(sessionId);
  const { announce, region } = useLiveAnnouncer();
  const [sent, setSent] = useState<Sent | null>(null);
  const setShellRoute = useUiStore((s) => s.setShellRoute);
  const openSettings = (): void => {
    setShellRoute({ kind: "settings", origin: null, section: "cloudLink" });
    onClose();
  };

  const answer = chat.data;
  const option = answer?.ok && answer.data.status === "ready" ? answer.data.chat : null;
  const refused = answer?.ok && answer.data.status === "refused" ? answer.data : null;
  const blocked = option?.state === "blocked" ? option.reason : null;
  const trouble =
    chat.isFetching && option === null
      ? null
      : (refused?.message ?? blocked ?? (option === null ? CONTINUE.unavailable : null));
  useEffect(() => {
    if (trouble !== null) announce("error", trouble);
  }, [trouble, announce]);

  if (sent !== null)
    return (
      <>
        {region}
        <SentStep sessionId={sessionId} sent={sent} announce={announce} onDone={onClose} />
      </>
    );
  if (option === null || trouble !== null)
    return (
      <>
        {region}
        <DialogHeader className="pb-5">
          <DialogTitle>{CONTINUE.name}</DialogTitle>
          <DialogDescription aria-busy={trouble === null}>{trouble ?? CONTINUE.loading}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="quiet" onClick={onClose}>
            {CONTINUE.cancel}
          </Button>
          {trouble === null || blocked !== null ? null : mendedInSettings(refused?.problem ?? null) ? (
            <Button onClick={openSettings}>{CONTINUE.settings}</Button>
          ) : (
            <Button onClick={() => void chat.refetch()}>{CONTINUE.retry}</Button>
          )}
        </DialogFooter>
      </>
    );
  return (
    <>
      {region}
      <WriteStep option={option} sending={sending} announce={announce} onSent={setSent} onClose={onClose} onSettings={openSettings} />
    </>
  );
}

function WriteStep({
  option,
  sending,
  announce,
  onSent,
  onClose,
  onSettings,
}: {
  readonly option: CloudSendOption;
  readonly sending: { current: boolean };
  readonly announce: Announce;
  readonly onSent: (sent: Sent) => void;
  readonly onClose: () => void;
  readonly onSettings: () => void;
}): JSX.Element {
  const why = useId();
  const link = useCloudLink();
  const going = useContinueInCloud();
  const [text, setText] = useState<string | undefined>(undefined);
  const [writing, setWriting] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const place = useRef<HTMLDivElement>(null);

  const length = sentWords("chat", text ?? "").length;
  const hold = writing || length === 0 ? NOTE.needed : length > (option.maxText ?? 0) ? NOTE.tooLong : null;

  const refuse = useCallback(
    (next: Refusal): void => {
      setRefusal(next);
      announce("error", next.message);
    },
    [announce],
  );
  useEffect(() => {
    if (refusal !== null) place.current?.scrollIntoView?.({ block: "nearest" });
  }, [refusal]);

  const go = async (): Promise<void> => {
    if (sending.current || hold !== null || text === undefined) return;
    sending.current = true;
    setRefusal(null);
    const result = await going.mutateAsync({ sessionId: option.id, seal: option.seal ?? "", text }).catch(() => null);
    sending.current = false;
    if (!result?.ok) refuse({ message: CONTINUE.unclear, problem: null });
    else if (result.data.status === "sent") onSent(result.data);
    else refuse({ message: result.data.items[0]?.reason ?? result.data.message, problem: result.data.problem });
  };

  return (
    <>
      <DialogHeader className="pb-5">
        <DialogTitle>{CONTINUE.name}</DialogTitle>
        <DialogDescription>{CONTINUE.lead}</DialogDescription>
      </DialogHeader>
      <StillHere sessionId={option.id} />
      <DialogBody>
        {refusal === null ? null : (
          <div ref={place}>
            <ErrorCallout
              compact
              title={refusal.message}
              actions={
                mendedInSettings(refusal.problem) ? (
                  <Button variant="quiet" size="sm" onClick={onSettings}>
                    {CONTINUE.settings}
                  </Button>
                ) : undefined
              }
            />
          </div>
        )}
        <p className="vex-send__item-name">{option.label}</p>
        <Note
          option={option}
          text={text}
          held={going.isPending}
          onText={setText}
          onWriting={setWriting}
          onRefused={refuse}
          onStart={() => setRefusal(null)}
          announce={announce}
        />
        <ul className="vex-send__facts">
          {link?.status === "connected" ? <li>{accountLine(link.account)}</li> : null}
          {CONTINUE.facts.map((fact) => (
            <li key={fact}>{fact}</li>
          ))}
        </ul>
        <p id={why} className="sr-only">
          {hold}
        </p>
      </DialogBody>
      <DialogFooter>
        <Button variant="quiet" disabled={going.isPending} onClick={onClose}>
          {CONTINUE.cancel}
        </Button>
        {/* Held by `aria-disabled` while it sends, so the key keeps the focus. */}
        <Button disabled={hold !== null} aria-disabled={going.isPending} aria-describedby={why} onClick={() => void go()}>
          {going.isPending ? CONTINUE.sending : CONTINUE.name}
        </Button>
      </DialogFooter>
    </>
  );
}

/** A chat that works by itself is not stopped by sending it: said where nothing scrolls it away. */
function StillHere({ sessionId }: { readonly sessionId: string }): JSX.Element | null {
  const { data, isPending } = useRuntimeState(sessionId);
  if (isPending) return null;
  const line = stillHereLine(data?.ok ? data.data : "unknown");
  return line === null ? null : (
    <DialogConsequence role="status" className="text-[13.5px] leading-[1.5]">
      <p>{line}</p>
    </DialogConsequence>
  );
}

/** The summary: the stored one is shown at once, a new one is written only from a press. */
function Note({
  option,
  text,
  held,
  onText,
  onWriting,
  onStart,
  onRefused,
  announce,
}: {
  readonly option: CloudSendOption;
  /** Undefined until there is a summary. */
  readonly text: string | undefined;
  /** It is being sent. */
  readonly held: boolean;
  readonly onText: (text: string) => void;
  readonly onWriting: (writing: boolean) => void;
  readonly onStart: () => void;
  readonly onRefused: (refusal: Refusal) => void;
  readonly announce: Announce;
}): JSX.Element {
  const root = useRef<HTMLDivElement>(null);
  const call = useRef<AbortableInvocation<CloudSendSummaryResult> | null>(null);
  const [work, setWork] = useState<"reading" | "writing" | null>(null);
  /** The pressed key is about to leave: its place takes the focus. */
  const follow = useRef(false);
  const stored = option.hasSummary === true;

  useEffect(() => {
    if (!follow.current) return;
    follow.current = false;
    root.current?.querySelector<HTMLElement>("[data-vex-send-focus]")?.focus();
  });

  const settle = (): void => {
    call.current = null;
    follow.current = root.current?.contains(document.activeElement) ?? false;
    setWork(null);
    onWriting(false);
  };
  const start = async (mode: "reading" | "writing"): Promise<void> => {
    if (call.current !== null) return;
    const mine = summarizeChatForCloud(option.id, mode === "writing", mode === "writing" && stored);
    call.current = mine;
    follow.current = mode === "writing";
    onStart();
    setWork(mode);
    onWriting(true);
    const answer = await mine.promise.catch(() => null);
    if (call.current !== mine) return;
    settle();
    if (answer?.ok && answer.data.status === "ready") {
      onText(answer.data.summary);
      announce("info", NOTE.ready);
      return;
    }
    const refused = answer?.ok && answer.data.status === "refused" ? answer.data : null;
    onRefused({ message: refused?.message ?? NOTE.failed, problem: refused?.problem ?? null });
  };
  const stop = (): void => {
    const mine = call.current;
    settle();
    mine?.cancel();
  };

  const first = useRef(start);
  useEffect(() => {
    if (stored) void first.current("reading");
    // Leaving stops the model.
    return () => {
      call.current?.cancel();
      call.current = null;
    };
  }, [stored]);

  if (work !== null)
    return (
      <div ref={root} className="vex-send__ask">
        <p className="vex-send__note">{work === "reading" ? NOTE.reading : NOTE.writing}</p>
        {work === "reading" ? null : (
          <Button variant="quiet" size="sm" aria-label="Cancel the summary" data-vex-send-focus onClick={stop}>
            {NOTE.stop}
          </Button>
        )}
      </div>
    );
  return (
    <div ref={root}>
      {text === undefined ? null : <WordsBox kind="chat" option={option} text={text} onText={onText} />}
      <div className="vex-send__ask">
        <Button
          variant="quiet"
          size="sm"
          disabled={held}
          data-vex-send-focus={text === undefined ? "" : undefined}
          onClick={() => void start("writing")}
        >
          {stored ? NOTE.renew : NOTE.write}
        </Button>
        {text === undefined ? (
          <Button
            variant="bare"
            size="sm"
            onClick={() => {
              follow.current = true;
              onStart();
              onText("");
            }}
          >
            {NOTE.self}
          </Button>
        ) : null}
        <p className="vex-send__note">{stored ? NOTE.stored : NOTE.cost}</p>
      </div>
    </div>
  );
}

function SentStep({
  sessionId,
  sent,
  announce,
  onDone,
}: {
  readonly sessionId: string;
  readonly sent: Sent;
  readonly announce: Announce;
  readonly onDone: () => void;
}): JSX.Element {
  const again = useOpenContinuedChat();
  const heading = useRef<HTMLHeadingElement>(null);
  const [opened, setOpened] = useState(sent.opened);
  const where = opened ? CONTINUED.opened : CONTINUED.notOpened;
  useEffect(() => heading.current?.focus(), []);
  // The focus reads the title; this says where the chat is.
  useEffect(() => announce("info", where), [announce, where]);
  const [failure, setFailure] = useState<string | null>(null);
  const open = async (): Promise<void> => {
    if (again.isPending) return;
    setFailure(null);
    const result = await again.mutateAsync(sessionId).catch(() => null);
    const done = result?.ok === true && result.data.status === "opened";
    setOpened(done);
    if (done) return;
    const message = result?.ok && result.data.status === "refused" ? result.data.message : CONTINUED.openFailed;
    setFailure(message);
    announce("error", message);
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle ref={heading} tabIndex={-1} className="outline-none">
          {CONTINUED.title}
        </DialogTitle>
        <DialogDescription>{where}</DialogDescription>
      </DialogHeader>
      <StillHere sessionId={sessionId} />
      <DialogBody>
        <ul className="vex-send__facts">
          <li>{CONTINUED.apart}</li>
          <li>{expiryLine(day(sent.expiresAt))}</li>
        </ul>
        {failure === null ? null : <ErrorCallout compact title={failure} />}
      </DialogBody>
      <DialogFooter>
        <Button variant="quiet" onClick={onDone}>
          {CONTINUED.done}
        </Button>
        <Button aria-disabled={again.isPending} onClick={() => void open()}>
          {again.isPending ? CONTINUED.opening : opened ? CONTINUED.again : CONTINUED.open}
        </Button>
      </DialogFooter>
    </>
  );
}
