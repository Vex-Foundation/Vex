/**
 * The dialog behind "Continue in VEX Cloud" for a mission: whether it can
 * move, what it needs there and what stays behind, then one press that stops
 * it, sends it and opens it in the browser. A mission that was sent shows the
 * way back instead.
 *
 * Main decides all of it and refuses every run of a mission that was sent;
 * this only shows it. Running it here without a clear answer from VEX Cloud
 * takes a second press, by which the user says that they looked.
 */

import { useCallback, useEffect, useId, useRef, useState, type JSX } from "react";
import { CLOUD_MISSION_PROGRESS_MAX, type CloudMissionInput, type CloudMissionSent, type CloudMissionState, type CloudMissionView } from "@shared/schemas/cloud-mission.js";
import type { CloudSendProblem } from "@shared/schemas/cloud-send.js";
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
import { useLiveAnnouncer } from "../../components/ui/live-region.js";
import { useCloudLink } from "../../lib/api/cloud-link.js";
import { useCloudMission, useContinueMission, useOpenCloudMission, useSendMissionAgain, useTakeBackMission } from "../../lib/api/cloud-mission.js";
import { useUiStore } from "../../stores/uiStore.js";
import { accountLine } from "./cloud-continue-copy.js";
import { FREE, HANDED, HANDED_KEYS, keptUntil, MISSION, UNSURE } from "./cloud-mission-copy.js";
import { counterLine } from "./screens/SettingsScreen/cloud-send/copy.js";

type Ready = Extract<CloudMissionView, { status: "ready" }>;
type Sent = Extract<CloudMissionSent, { status: "sent" }>;
interface Refusal {
  readonly message: string;
  readonly problem: CloudSendProblem | null;
}

/** Mended in Settings > VEX Cloud. */
const LINK: ReadonlySet<CloudSendProblem> = new Set(["not_connected", "link_ended", "unconfirmed"]);
const mendedInSettings = (problem: CloudSendProblem | null): boolean => problem !== null && LINK.has(problem);

const day = (iso: string): string =>
  new Date(iso).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric" });

export function CloudMissionDialog({ sessionId, onClose }: { readonly sessionId: string; readonly onClose: () => void }): JSX.Element {
  /** While it works, the answer must have a place to be read. */
  const working = useRef(false);
  const close = useCallback((): void => {
    if (!working.current) onClose();
  }, [onClose]);
  return (
    <Dialog open onOpenChange={(next) => (next ? undefined : close())}>
      {/* A click beside it must not take the note the user wrote. */}
      <DialogContent backdrop="none" closeOnBackdropClick={false} data-vex-cloud-mission="">
        <Steps sessionId={sessionId} working={working} onClose={close} />
      </DialogContent>
    </Dialog>
  );
}

function Steps({
  sessionId,
  working,
  onClose,
}: {
  readonly sessionId: string;
  readonly working: { current: boolean };
  readonly onClose: () => void;
}): JSX.Element {
  const mission = useCloudMission(sessionId);
  const { announce, region } = useLiveAnnouncer();
  const going = useContinueMission();
  const again = useSendMissionAgain();
  const back = useTakeBackMission();
  const opening = useOpenCloudMission();
  const setShellRoute = useUiStore((s) => s.setShellRoute);
  /** The user's own version of the note; it outlives a refusal. */
  const [note, setNote] = useState<string | undefined>(undefined);
  const [sent, setSent] = useState<Sent | null>(null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  /** Set once VEX Cloud could not say, and once it runs here again. */
  const [after, setAfter] = useState<"unsure" | "free" | "checked" | null>(null);

  const openSettings = (): void => {
    setShellRoute({ kind: "settings", origin: null, section: "cloudLink" });
    onClose();
  };
  const refuse = (message: string, problem: CloudSendProblem | null = null): void => {
    setRefusal({ message, problem });
    announce("error", message);
  };
  /** One change at a time; the dialog stays open until it is answered. */
  const work = async <T,>(change: () => Promise<{ ok: true; data: T } | { ok: false }>, unclear: string): Promise<T | null> => {
    if (working.current) return null;
    working.current = true;
    setRefusal(null);
    const result = await change().catch(() => null);
    working.current = false;
    if (result?.ok) return result.data;
    refuse(unclear);
    return null;
  };
  const took = (answer: CloudMissionSent | null): void => {
    if (answer === null) return;
    if (answer.status === "sent") setSent(answer);
    else refuse(answer.message, answer.problem);
  };
  const go = async (view: Ready): Promise<void> =>
    took(
      await work(
        async () => going.mutateAsync({ sessionId, missionId: view.missionId, seal: view.seal, progress: note ?? view.progress }),
        MISSION.unclear,
      ),
    );
  const sendAgain = async (input: CloudMissionInput): Promise<void> => took(await work(async () => again.mutateAsync(input), HANDED_KEYS.failed));
  const takeBack = async (input: CloudMissionInput, confirmed: boolean): Promise<void> => {
    const answer = await work(async () => back.mutateAsync({ ...input, confirmed }), HANDED_KEYS.failed);
    if (answer === null) return;
    if (answer.status === "refused") {
      // Without an answer there is nothing for the user to confirm.
      setAfter(null);
      return refuse(answer.message, answer.problem);
    }
    setSent(null);
    setAfter(answer.status === "started" ? null : answer.status === "unsure" ? "unsure" : confirmed ? "checked" : "free");
  };
  const open = async (input: CloudMissionInput): Promise<void> => {
    const answer = await work(async () => opening.mutateAsync(input), HANDED_KEYS.openFailed);
    if (answer?.status === "refused") return refuse(answer.message);
    if (answer !== null) setSent((was) => (was === null ? null : { ...was, opened: true }));
  };

  const view = mission.data?.ok ? mission.data.data : null;
  const trouble =
    after !== null || view?.status === "ready" || view?.status === "handed_over" || (mission.isFetching && view === null)
      ? null
      : (view?.message ?? MISSION.unavailable);
  useEffect(() => {
    if (trouble !== null) announce("error", trouble);
  }, [trouble, announce]);

  const callout =
    refusal === null ? null : (
      <ErrorCallout
        compact
        title={refusal.message}
        actions={
          mendedInSettings(refusal.problem) ? (
            <Button variant="quiet" size="sm" onClick={openSettings}>
              {MISSION.settings}
            </Button>
          ) : undefined
        }
      />
    );

  if (after === "free" || after === "checked")
    return (
      <>
        {region}
        <Told title={FREE.title} line={after === "checked" ? FREE.lineChecked : FREE.line} />
        <DialogFooter>
          <Button onClick={onClose}>{HANDED_KEYS.close}</Button>
        </DialogFooter>
      </>
    );
  if (view?.status === "handed_over") {
    const input = { sessionId, missionId: view.missionId };
    return (
      <>
        {region}
        <Handed
          state={view.state}
          sent={sent}
          unsure={after === "unsure"}
          busy={again.isPending ? "again" : back.isPending ? "back" : opening.isPending ? "open" : null}
          callout={callout}
          onAgain={() => void sendAgain(input)}
          onOpen={() => void open(input)}
          onTakeBack={(confirmed) => void takeBack(input, confirmed)}
          onBack={() => setAfter(null)}
          onClose={onClose}
        />
      </>
    );
  }
  if (view?.status !== "ready")
    return (
      <>
        {region}
        <DialogHeader className="pb-5">
          <DialogTitle>{MISSION.name}</DialogTitle>
          <DialogDescription aria-busy={trouble === null}>{trouble ?? MISSION.loading}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="quiet" onClick={onClose}>
            {MISSION.cancel}
          </Button>
          {trouble === null ? null : mendedInSettings(view?.problem ?? null) ? (
            <Button onClick={openSettings}>{MISSION.settings}</Button>
          ) : view?.problem === "mission_cannot_move" || view?.problem === "mission_never_ran" ? null : (
            <Button onClick={() => void mission.refetch()}>{MISSION.retry}</Button>
          )}
        </DialogFooter>
      </>
    );
  return (
    <>
      {region}
      <WriteStep
        view={view}
        note={note ?? view.progress}
        onNote={setNote}
        pending={going.isPending}
        callout={callout}
        onGo={() => void go(view)}
        onClose={onClose}
      />
    </>
  );
}

/** A title that takes the focus, so the new state is read. */
function Told({ title, line }: { readonly title: string; readonly line: string }): JSX.Element {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [title]);
  return (
    <DialogHeader className="pb-5">
      <DialogTitle ref={heading} tabIndex={-1} className="outline-none">
        {title}
      </DialogTitle>
      <DialogDescription>{line}</DialogDescription>
    </DialogHeader>
  );
}

function Lines({ title, lines }: { readonly title: string; readonly lines: readonly string[] }): JSX.Element | null {
  return lines.length === 0 ? null : (
    <>
      <p className="vex-send__item-name">{title}</p>
      <ul className="vex-send__facts">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </>
  );
}

function WriteStep({
  view,
  note,
  onNote,
  pending,
  callout,
  onGo,
  onClose,
}: {
  readonly view: Ready;
  readonly note: string;
  readonly onNote: (note: string) => void;
  readonly pending: boolean;
  readonly callout: JSX.Element | null;
  readonly onGo: () => void;
  readonly onClose: () => void;
}): JSX.Element {
  const id = useId();
  const link = useCloudLink();
  const place = useRef<HTMLDivElement>(null);
  const over = note.trim().length > CLOUD_MISSION_PROGRESS_MAX;
  useEffect(() => {
    if (callout !== null) place.current?.scrollIntoView?.({ block: "nearest" });
  }, [callout]);
  return (
    <>
      <DialogHeader className="pb-5">
        <DialogTitle>{MISSION.name}</DialogTitle>
        <DialogDescription>{MISSION.lead}</DialogDescription>
      </DialogHeader>
      <DialogConsequence className="text-[13.5px] leading-[1.5]">
        <p>{view.running ? MISSION.stops : MISSION.stopped}</p>
      </DialogConsequence>
      <DialogBody>
        <div ref={place}>{callout}</div>
        <p className="vex-send__item-name">{view.title ?? view.goal.slice(0, 120)}</p>
        <Lines title={MISSION.goesOn} lines={view.goesOn} />
        <Lines title={MISSION.cannotGoOn} lines={view.cannotGoOn} />
        <Lines title={MISSION.staysBehind} lines={[...(view.staysBehind.length === 0 ? [MISSION.nothingSeen] : view.staysBehind), MISSION.mayMiss]} />
        <Lines title={MISSION.needs} lines={MISSION.needsList} />
        <div className="vex-send__words">
          <label htmlFor={id} className="vex-send__words-label">
            {MISSION.noteLabel}
          </label>
          <textarea
            id={id}
            className="vex-send__box"
            rows={8}
            value={note}
            readOnly={pending}
            aria-invalid={over}
            aria-describedby={`${id}-hint ${id}-count`}
            onChange={(event) => onNote(event.target.value)}
          />
          <p id={`${id}-count`} className="vex-send__count" data-over={over ? "" : undefined}>
            {counterLine(note.trim().length, CLOUD_MISSION_PROGRESS_MAX)}
          </p>
          <p id={`${id}-hint`} className="vex-send__note">
            {MISSION.noteHint}
          </p>
        </div>
        <ul className="vex-send__facts">
          {link?.status === "connected" ? <li>{accountLine(link.account)}</li> : null}
          {[...view.notes, ...MISSION.facts].map((fact) => (
            <li key={fact}>{fact}</li>
          ))}
        </ul>
        <p id={`${id}-why`} className="sr-only">
          {over ? MISSION.noteTooLong : null}
        </p>
      </DialogBody>
      <DialogFooter>
        <Button variant="quiet" disabled={pending} onClick={onClose}>
          {MISSION.cancel}
        </Button>
        {/* Held by `aria-disabled` while it works, so the key keeps the focus. */}
        <Button disabled={over} aria-disabled={pending} aria-describedby={`${id}-why`} onClick={onGo}>
          {pending ? (view.running ? MISSION.stopping : MISSION.going) : view.running ? MISSION.stopAndGo : MISSION.name}
        </Button>
      </DialogFooter>
    </>
  );
}

function Handed({
  state,
  sent,
  unsure,
  busy,
  callout,
  onAgain,
  onOpen,
  onTakeBack,
  onBack,
  onClose,
}: {
  readonly state: CloudMissionState;
  readonly sent: Sent | null;
  readonly unsure: boolean;
  readonly busy: "again" | "back" | "open" | null;
  readonly callout: JSX.Element | null;
  readonly onAgain: () => void;
  readonly onOpen: () => void;
  readonly onTakeBack: (confirmed: boolean) => void;
  readonly onBack: () => void;
  readonly onClose: () => void;
}): JSX.Element {
  const held = busy !== null;
  if (state !== "started" && unsure)
    return (
      <>
        <Told title={UNSURE.title} line={UNSURE.line} />
        <DialogBody>{callout}</DialogBody>
        <DialogFooter>
          <Button variant="quiet" disabled={held} onClick={onBack}>
            {UNSURE.back}
          </Button>
          <Button variant="ink" aria-disabled={held} onClick={() => onTakeBack(true)}>
            {busy === "back" ? HANDED_KEYS.takingBack : UNSURE.confirm}
          </Button>
        </DialogFooter>
      </>
    );
  return (
    <>
      <Told title={HANDED[state].title} line={HANDED[state].line} />
      <DialogBody>
        {callout}
        {sent === null || state !== "offered" ? null : (
          <ul className="vex-send__facts">
            {sent.opened ? null : <li>{HANDED_KEYS.notOpened}</li>}
            <li>{keptUntil(day(sent.expiresAt))}</li>
          </ul>
        )}
      </DialogBody>
      <DialogFooter>
        <Button variant="quiet" disabled={held} onClick={onClose}>
          {HANDED_KEYS.close}
        </Button>
        {state === "started" ? null : (
          <Button variant="quiet" aria-disabled={held} onClick={() => onTakeBack(false)}>
            {busy === "back" ? HANDED_KEYS.takingBack : HANDED_KEYS.takeBack}
          </Button>
        )}
        {state === "sending" ? (
          <Button aria-disabled={held} onClick={onAgain}>
            {busy === "again" ? MISSION.going : HANDED_KEYS.again}
          </Button>
        ) : (
          <Button aria-disabled={held} onClick={onOpen}>
            {busy === "open" ? HANDED_KEYS.opening : HANDED_KEYS.open}
          </Button>
        )}
      </DialogFooter>
    </>
  );
}
