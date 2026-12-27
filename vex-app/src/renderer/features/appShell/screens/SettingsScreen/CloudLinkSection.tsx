/**
 * Settings > VEX Cloud: connect this computer to a VEX Cloud account.
 *
 * The approval happens in the browser. This view opens it, waits, then asks
 * the one question that matters: is this your account? The account is shown
 * in full, because a wrong one is only noticed if all of it can be read.
 *
 * While connected, "Send to VEX Cloud" opens in this view's place. It closes,
 * with everything picked in it, as soon as the link is gone.
 */

import { useCallback, useEffect, useRef, useState, type JSX, type ReactNode } from "react";
import type { CloudLinkView } from "@shared/schemas/cloud-link.js";
import { Button } from "../../../../components/ui/button.js";
import { type CloudLinkStep, useCloudLink, useCloudLinkStep } from "../../../../lib/api/cloud-link.js";
import { CLOUD_LINK_LEAD, CLOUD_LINK_NAME, CLOUD_LINK_PROBLEMS, cloudLinkRegisterStatus } from "./cloud-link-copy.js";
import { CloudSend } from "./cloud-send/CloudSend.js";
import { SEND_HELP, SEND_NAME, SEND_OPEN } from "./cloud-send/copy.js";
import { SettingsHead } from "./SettingsHead.js";

const day = (iso: string): string =>
  new Date(iso).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric" });

export function CloudLinkSection(): JSX.Element {
  const view = useCloudLink();
  const step = useCloudLinkStep();
  // Apart from the buttons: this check is not something the user is waiting for.
  const { mutate: recheck } = useCloudLinkStep();
  const check = useCallback((): void => recheck("refresh"), [recheck]);
  // On opening, and on coming back to Vex: the link may have been ended in the browser meanwhile.
  useEffect(() => {
    check();
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [check]);
  const [sending, setSending] = useState(false);
  /** A sending the end of the link cut off: said here, since its own view is gone. */
  const [stopped, setStopped] = useState<string | null>(null);
  const place = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const wasSending = useRef(false);
  // A read that failed says nothing about the link, so it closes nothing.
  const gone = view !== null && view.status !== "connected";
  if (sending && gone) setSending(false);
  useEffect(() => {
    // Back to the key that opened it, or to this view when that key is gone too.
    if (wasSending.current && !sending) (opener.current ?? place.current)?.focus();
    wasSending.current = sending;
  }, [sending]);
  const run = (next: CloudLinkStep): void => {
    setStopped(null);
    step.mutate(next);
  };
  const busy = step.isPending;
  const failure = step.data?.ok === false ? step.data.error.message : null;
  return (
    <>
      <SettingsHead title={CLOUD_LINK_NAME} status={cloudLinkRegisterStatus(view)} lead={CLOUD_LINK_LEAD} />
      {sending ? (
        <CloudSend onClose={() => setSending(false)} onRecheck={check} onStopped={setStopped} />
      ) : (
        <div>
          <div ref={place} tabIndex={-1} className="outline-none" data-vex-cloud-link={view?.status ?? "loading"} aria-live="polite">
            {view === null ? null : <Body view={view} busy={busy} run={run} />}
            {failure === null ? null : (
              <p role="alert" className="vex-pref__alert">
                {failure}
              </p>
            )}
            {stopped === null || !gone ? null : (
              <p role="alert" className="vex-pref__alert">
                {stopped}
              </p>
            )}
          </div>
          {view?.status !== "connected" ? null : (
            <Row title={SEND_NAME} help={SEND_HELP} under>
              <Button
                ref={opener}
                disabled={busy}
                onClick={() => {
                  setStopped(null);
                  setSending(true);
                }}
              >
                {SEND_OPEN}
              </Button>
            </Row>
          )}
        </div>
      )}
    </>
  );
}

function Body({
  view,
  busy,
  run,
}: {
  readonly view: CloudLinkView;
  readonly busy: boolean;
  readonly run: (step: CloudLinkStep) => void;
}): JSX.Element {
  switch (view.status) {
    case "locked":
      return <Row title="Vex is locked" help="Unlock Vex to connect this computer." />;
    case "none":
      return (
        <Row
          title="Connect your account"
          help="Sign in to VEX Cloud in your browser and approve this computer."
          problem={view.problem === null ? null : CLOUD_LINK_PROBLEMS[view.problem]}
        >
          <Button disabled={busy} onClick={() => run("start")}>
            {busy ? "Opening your browser..." : "Connect"}
          </Button>
        </Row>
      );
    case "waiting":
      return (
        <Row title="Finish in your browser" help="Sign in to VEX Cloud and press Connect. Then come back to Vex.">
          <Button variant="quiet" onClick={() => run("cancel")}>
            Cancel
          </Button>
        </Row>
      );
    case "asking":
      return (
        <Row
          title="Is this your account?"
          account={view.account}
          help="Only say yes if you recognize it."
        >
          <Button variant="quiet" disabled={busy} onClick={() => run("no")}>
            No
          </Button>
          <Button disabled={busy} onClick={() => run("yes")}>
            {busy ? "Connecting..." : "Yes, connect"}
          </Button>
        </Row>
      );
    case "connected":
      return (
        <Row title="Connected to" account={view.account} help={`Stays connected until ${day(view.expiresAt)}, unless unused for 90 days.`}>
          <Button variant="quiet" disabled={busy} onClick={() => run("disconnect")}>
            {busy ? "Disconnecting..." : "Disconnect"}
          </Button>
        </Row>
      );
    case "ending":
      return (
        <Row
          title="Not fully disconnected yet"
          account={view.account}
          help="This computer has stopped using the account, but VEX Cloud could not be reached. Vex will try again."
        >
          <Button variant="quiet" disabled={busy} onClick={() => run("disconnect")}>
            {busy ? "Trying..." : "Try again"}
          </Button>
        </Row>
      );
  }
}

function Row({
  title,
  account,
  help,
  problem = null,
  under = false,
  children,
}: {
  readonly title: string;
  readonly account?: string;
  readonly help: string;
  readonly problem?: string | null;
  /** It follows another row, whose rule it shares. */
  readonly under?: boolean;
  readonly children?: ReactNode;
}): JSX.Element {
  return (
    <section aria-label={title} className={under ? "vex-pref" : "vex-pref vex-pref--top"}>
      <div>
        <h2 className="vex-pref__title">{title}</h2>
        {account === undefined ? null : (
          <p className="vex-pref__title vex-pref__em break-all" data-vex-cloud-link-account>
            {account}
          </p>
        )}
        <p className="vex-pref__help">{help}</p>
        {problem === null ? null : <p className="vex-pref__alert">{problem}</p>}
      </div>
      <div className="vex-pref__control">{children}</div>
    </section>
  );
}
