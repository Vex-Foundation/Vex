/**
 * The words of one picked item: a box with a counter for a memory or a
 * mission that is too long, and a chat's summary, which is written or shown
 * only when the user asks and can be changed before it is sent.
 */

import { useEffect, useId, useRef, useState, type JSX } from "react";
import type { CloudSendOption, CloudSendProblem, CloudSendSummaryResult } from "@shared/schemas/cloud-send.js";
import type { AbortableInvocation } from "@shared/types/bridge/common.js";
import { Button } from "../../../../../components/ui/button.js";
import { summarizeChatForCloud } from "../../../../../lib/api/cloud-send.js";
import { sentWords } from "./choices.js";
import { counterLine, WORDS } from "./copy.js";

export type WordsKind = "memory" | "chat" | "mission";

export function WordsBox({
  kind,
  option,
  text,
  onText,
}: {
  readonly kind: WordsKind;
  readonly option: CloudSendOption;
  readonly text: string;
  readonly onText: (text: string) => void;
}): JSX.Element {
  const id = useId();
  const max = option.maxText ?? 0;
  const length = sentWords(kind, text).length;
  return (
    <div className="vex-send__words">
      <label htmlFor={id} className="vex-send__words-label">
        {WORDS[kind]}
        <span className="sr-only">, {option.label}</span>
      </label>
      <textarea
        id={id}
        className="vex-send__box"
        rows={kind === "memory" ? 4 : 8}
        value={text}
        aria-invalid={length > max || length === 0}
        aria-describedby={`${id}-count`}
        data-vex-send-focus
        onChange={(event) => onText(event.target.value)}
      />
      <p id={`${id}-count`} className="vex-send__count" data-over={length > max ? "" : undefined}>
        {counterLine(length, max)}
      </p>
    </div>
  );
}

export function ChatSummary({
  option,
  text,
  onText,
  onReady,
  onLinkProblem,
}: {
  readonly option: CloudSendOption;
  /** Undefined until there is a summary. */
  readonly text: string | undefined;
  readonly onText: (text: string) => void;
  /** Says a result aloud. */
  readonly onReady: (severity: "info" | "error", message: string) => void;
  readonly onLinkProblem: (problem: CloudSendProblem) => void;
}): JSX.Element {
  const root = useRef<HTMLDivElement>(null);
  const call = useRef<AbortableInvocation<CloudSendSummaryResult> | null>(null);
  const [writing, setWriting] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  /** The pressed key is about to leave the page: its place takes the focus. */
  const follow = useRef(false);

  // Unticking the chat, or leaving, stops the model.
  useEffect(
    () => () => {
      call.current?.cancel();
      call.current = null;
    },
    [],
  );
  useEffect(() => {
    if (!follow.current) return;
    follow.current = false;
    root.current?.querySelector<HTMLElement>("[data-vex-send-focus]")?.focus();
  });

  const settle = (message: string | null): void => {
    call.current = null;
    // Only from the key that is leaving; never away from something else the user went on to.
    follow.current = root.current?.contains(document.activeElement) ?? false;
    setWriting(false);
    setFailure(message);
  };
  const start = async (): Promise<void> => {
    if (call.current !== null) return;
    const mine = summarizeChatForCloud(option.id, option.hasSummary !== true);
    call.current = mine;
    follow.current = true;
    setFailure(null);
    setWriting(true);
    const answer = await mine.promise.catch(() => null);
    if (call.current !== mine) return;
    if (answer?.ok && answer.data.status === "ready") {
      onText(answer.data.summary);
      settle(null);
      onReady("info", WORDS.ready);
      return;
    }
    const refusal = answer?.ok && answer.data.status === "refused" ? answer.data : null;
    const message = refusal?.message ?? WORDS.failed;
    settle(message);
    onReady("error", message);
    if (refusal !== null) onLinkProblem(refusal.problem);
  };
  const stop = (): void => {
    const mine = call.current;
    settle(null);
    mine?.cancel();
  };

  const stored = option.hasSummary === true;
  const blank = (text ?? "").trim() === "";
  return (
    <div ref={root} className="vex-send__summary">
      {writing ? (
        <div className="vex-send__ask">
          <p className="vex-send__note">{WORDS.writing}</p>
          <Button variant="quiet" size="sm" aria-label={`Cancel the summary, ${option.label}`} data-vex-send-focus onClick={stop}>
            {WORDS.stop}
          </Button>
        </div>
      ) : (
        <>
          {text === undefined ? null : <WordsBox kind="chat" option={option} text={text} onText={onText} />}
          {blank ? (
            <div className="vex-send__ask">
              <Button
                variant="quiet"
                size="sm"
                aria-label={`${stored ? WORDS.show : WORDS.write}, ${option.label}`}
                data-vex-send-focus
                onClick={() => void start()}
              >
                {stored ? WORDS.show : WORDS.write}
              </Button>
              {text === undefined ? (
                <Button
                  variant="bare"
                  size="sm"
                  aria-label={`${WORDS.self}, ${option.label}`}
                  onClick={() => {
                    follow.current = true;
                    setFailure(null);
                    onText("");
                  }}
                >
                  {WORDS.self}
                </Button>
              ) : null}
              <p className="vex-send__note">{stored ? WORDS.stored : WORDS.cost}</p>
            </div>
          ) : null}
          {failure === null ? null : <p className="vex-pref__alert">{failure}</p>}
        </>
      )}
    </div>
  );
}
