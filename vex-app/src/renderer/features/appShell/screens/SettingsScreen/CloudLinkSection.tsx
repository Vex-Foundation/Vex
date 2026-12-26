/**
 * Settings > VEX Cloud: connect this computer to a VEX Cloud account.
 *
 * The approval happens in the browser. This view opens it, waits, then asks
 * the one question that matters: is this your account? The account is shown
 * in full, because a wrong one is only noticed if all of it can be read.
 */

import { useEffect, type JSX, type ReactNode } from "react";
import type { CloudLinkView } from "@shared/schemas/cloud-link.js";
import { Button } from "../../../../components/ui/button.js";
import { type CloudLinkStep, useCloudLink, useCloudLinkStep } from "../../../../lib/api/cloud-link.js";
import { CLOUD_LINK_LEAD, CLOUD_LINK_NAME, CLOUD_LINK_PROBLEMS, cloudLinkRegisterStatus } from "./cloud-link-copy.js";
import { SettingsHead } from "./SettingsHead.js";

const day = (iso: string): string =>
  new Date(iso).toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric" });

export function CloudLinkSection(): JSX.Element {
  const view = useCloudLink();
  const step = useCloudLinkStep();
  // Apart from the buttons: this check is not something the user is waiting for.
  const { mutate: recheck } = useCloudLinkStep();
  // On opening, and on coming back to Vex: the link may have been ended in the browser meanwhile.
  useEffect(() => {
    const check = (): void => recheck("refresh");
    check();
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [recheck]);
  const busy = step.isPending;
  const failure = step.data?.ok === false ? step.data.error.message : null;
  return (
    <>
      <SettingsHead title={CLOUD_LINK_NAME} status={cloudLinkRegisterStatus(view)} lead={CLOUD_LINK_LEAD} />
      <div data-vex-cloud-link={view?.status ?? "loading"} aria-live="polite">
        {view === null ? null : <Body view={view} busy={busy} run={step.mutate} />}
        {failure === null ? null : (
          <p role="alert" className="vex-pref__alert">
            {failure}
          </p>
        )}
      </div>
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
          title="Not connected"
          help="Your browser opens VEX Cloud. Press Connect there, then come back here."
          problem={view.problem === null ? null : CLOUD_LINK_PROBLEMS[view.problem]}
        >
          <Button disabled={busy} onClick={() => run("start")}>
            {busy ? "Opening your browser..." : "Connect"}
          </Button>
        </Row>
      );
    case "waiting":
      return (
        <Row title="Waiting for your browser" help="Press Connect on the VEX Cloud page, then come back here.">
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
          help="Say yes only if you know this account. This computer will be connected to it."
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
        <Row title="Connected to" account={view.account} help={`Until ${day(view.expiresAt)}, or after 90 days without use.`}>
          <Button variant="quiet" disabled={busy} onClick={() => run("disconnect")}>
            {busy ? "Disconnecting..." : "Disconnect"}
          </Button>
        </Row>
      );
    case "ending":
      return (
        <Row
          title="Disconnected on this computer"
          account={view.account}
          help="VEX Cloud has not confirmed it yet. Vex tries again each time you unlock it. You can also disconnect this computer in VEX Cloud."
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
  children,
}: {
  readonly title: string;
  readonly account?: string;
  readonly help: string;
  readonly problem?: string | null;
  readonly children?: ReactNode;
}): JSX.Element {
  return (
    <section aria-label={title} className="vex-pref vex-pref--top">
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
