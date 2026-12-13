/**
 * The Preferences section of the Settings page (docs/design/H3-DESKTOP.md
 * section 4.25), drawn calm like Settings > Models: nothing is boxed. Under
 * the head, four sections stand on the page ground, each its caps label (an
 * h3) over ruled rows:
 *
 * ```
 * APPEARANCE      Show Vex
 * CHAT            Enter key (a radio pair), then one muted line on the
 *                 session permission
 * NOTIFICATIONS   one indented group: When Vex needs you (the OS line under
 *                 it when the OS refuses), Count on the app icon, Turn
 *                 finished, Price alerts, Wallet activity
 * STUDIO          Multi-line paste warning
 * ```
 *
 * A row says one short line; whatever else it used to say stands behind its
 * "More" key (`aria-expanded`), word for word, so no explanation is lost.
 * Every switch writes the same key it always did, through the same setter,
 * with the same default. There is no master notification switch: each
 * switch stays its own stored setting (owner's brief, 2026-12-13).
 *
 * There is no Background row (owner decision, 2026-11-08): it offered an
 * image for the print window of Vex's sidebar, which H3 no longer has. A
 * stored image stays where main keeps it, unread, so nothing is lost.
 *
 * There is no theme row: H3 is dark only (the H3 revamp plan, decision 6),
 * so Celeris and the "System" choice left with the theme picker, and a saved
 * choice migrates to dark (`uiStore/persistence.ts`, v23).
 *
 * Show Vex is Kimm's open or closed choice in chats (`vexOpenChat`,
 * docs/design/H3-DESKTOP.md section 3.5; plan row S4-14), the same choice her
 * corner key, the Vex key and the chord write. It replaced R3's two rows,
 * Show avatar (with its "Looking at you" preview) and Open Vex's sidebar in
 * chats: v24 folded a stored "avatar off" into it. The chat slot is written
 * directly because the frame's own setter writes the CURRENT page's slot,
 * and this page is a table page (`vexOpenPages`).
 */

import { useId, useRef, useState, type JSX, type KeyboardEvent, type ReactNode } from "react";
import { LineCheck, LineChevronDown } from "../../../../components/icons/line/index.js";
import { useUiStore } from "../../../../stores/uiStore.js";
import {
  setSubmitKeyBehavior,
  useSubmitKeyBehavior,
  type SubmitKeyBehavior,
} from "../../../../lib/composer-submission-policy.js";
import {
  useNeedsYouBadgeSetting,
  useNeedsYouOsSetting,
  useNotificationOsStatus,
  usePriceAlertsOsSetting,
  useWalletActivityOsSetting,
} from "../../../../lib/api/notification-preferences.js";
import type { NotificationStatus } from "@shared/schemas/preferences.js";
import { studioPlatform, type StudioPlatform } from "../../studio/keybindings-labels.js";
import { vexToggleShortcutLabel } from "../../../vex/vex-toggle-shortcut.js";
import { SettingsHead } from "./SettingsHead.js";

interface SubmitChoice {
  readonly id: SubmitKeyBehavior;
  readonly label: string;
}

const SUBMIT_CHOICES: ReadonlyArray<SubmitChoice> = [
  { id: "enter", label: "Enter sends" },
  { id: "mod-enter", label: "Ctrl/Cmd+Enter sends" },
];

/**
 * One section on the page ground: its caps label (an h3, the Models page's
 * `.vex-mdl-sec__title`) over its rows. A `group` section holds its rows as
 * one indented group named by the label; a `foot` is a muted line under
 * the rules.
 */
function PrefSection({
  title,
  seam,
  group = false,
  foot = null,
  children,
}: {
  readonly title: string;
  readonly seam: string;
  readonly group?: boolean;
  /** A muted line under the rows, outside the rules. */
  readonly foot?: ReactNode;
  readonly children: ReactNode;
}): JSX.Element {
  const titleId = useId();
  return (
    <section className="vex-mdl-sec vex-prf-sec" aria-labelledby={titleId} {...{ [seam]: "" }}>
      <h3 id={titleId} className="vex-mdl-sec__title">
        {title}
      </h3>
      {group ? (
        <div role="group" aria-labelledby={titleId} className="vex-prf-list vex-prf-list--group">
          {children}
        </div>
      ) : (
        <div className="vex-prf-list">{children}</div>
      )}
      {foot}
    </section>
  );
}

/**
 * The small "More" key and what it holds: the row's full words, hidden until
 * it is pressed. Its name says whose words they are ("More about Show Vex").
 */
function useMore(name: string, more: ReactNode | undefined): {
  readonly key: ReactNode;
  readonly panel: ReactNode;
} {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  if (more === undefined) return { key: null, panel: null };
  return {
    key: (
      <button
        type="button"
        className="vex-prf-more"
        aria-label={`More about ${name}`}
        aria-expanded={open}
        aria-controls={panelId}
        data-vex-pref-more=""
        onClick={() => setOpen((was) => !was)}
      >
        More
        <LineChevronDown size={14} />
      </button>
    ),
    panel: (
      <div id={panelId} className="vex-prf-more__panel" hidden={!open} data-vex-pref-more-panel="">
        {more}
      </div>
    ),
  };
}

/**
 * One setting row: the name and its one line at the left, its control at the
 * right, a rule under it. With `controlId` the name is the control's
 * `<label>`, and its press area spans the row's head (VEX Cloud's built
 * preference row, owner decision 2026-11-09), so a press anywhere on a switch
 * row flips the switch; the More key and its words stand above that area.
 */
function PrefRow({
  name,
  hint,
  hintId,
  more,
  note = null,
  seam,
  controlId,
  children,
}: {
  readonly name: string;
  readonly hint: ReactNode;
  readonly hintId?: string;
  /** The row's full words, behind its More key. */
  readonly more?: ReactNode;
  /** A line under the hint that says something is wrong, and what to do. */
  readonly note?: ReactNode;
  readonly seam: string;
  /** The id of the one control the whole row presses. */
  readonly controlId?: string;
  readonly children: ReactNode;
}): JSX.Element {
  const { key, panel } = useMore(name, more);
  return (
    <div className="vex-prf-row" {...{ [seam]: "" }}>
      <div className="vex-prf-row__head">
        <div className="vex-prf-row__text">
          {controlId === undefined ? (
            <div className="vex-prf-row__name">{name}</div>
          ) : (
            <label htmlFor={controlId} className="vex-prf-row__name" data-vex-pref-row-press="">
              {name}
            </label>
          )}
          <div className="vex-prf-row__hintline">
            <p className="vex-prf-row__hint" id={hintId}>
              {hint}
            </p>
            {key}
          </div>
          {note}
        </div>
        <div className="vex-prf-row__control">{children}</div>
      </div>
      {panel}
    </div>
  );
}

/** One switch row: the name is the switch's label, its line describes it. */
function SwitchRow({
  name,
  hint,
  more,
  note = null,
  enabled,
  onToggle,
  seam,
}: {
  readonly name: string;
  readonly hint: string;
  readonly more?: ReactNode;
  readonly note?: ReactNode;
  readonly enabled: boolean;
  readonly onToggle: () => void;
  readonly seam: string;
}): JSX.Element {
  const id = useId();
  const hintId = useId();
  return (
    <PrefRow name={name} hint={hint} hintId={hintId} more={more} note={note} seam={seam} controlId={id}>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={enabled}
        aria-label={name}
        aria-describedby={hintId}
        onClick={onToggle}
        className="vex-switch"
      />
    </PrefRow>
  );
}

/** Its full words, as the row said them before the calm pass. */
function showVexHelp(chord: string): string {
  return `Vex's panel at the chat's top right, in chats, on approvals and in Studio. Off, the panel closes and the chat shows where she stood, with nothing in it moving; the Vex key in the header or ${chord} brings her back, and her state word stays on that key. Pages and the Lighter desk keep a choice of their own, and in a window under 1024 wide she starts closed on every visit.`;
}

/** Show Vex's one line, with the chord this platform binds (⇧⌘B on a Mac, Ctrl+Shift+B elsewhere). */
export function showVexHint(platform: StudioPlatform): string {
  return `Her panel beside chats, approvals and Studio. ${vexToggleShortcutLabel(platform)} toggles it.`;
}

function ShowVexRow(): JSX.Element {
  const enabled = useUiStore((state) => state.vexOpenChat);
  return (
    <SwitchRow
      name="Show Vex"
      hint={showVexHint(studioPlatform)}
      more={<p>{showVexHelp(vexToggleShortcutLabel(studioPlatform))}</p>}
      enabled={enabled}
      onToggle={() => useUiStore.setState({ vexOpenChat: !enabled })}
      seam="data-vex-settings-vex-open-chat"
    />
  );
}

/**
 * The Enter key: a pair of radios. The chosen one carries a tick, the chosen
 * fill and an ink edge, so it never rests on a hue; the arrow keys move the
 * choice, as a radio group's do.
 */
function SubmitKeyRow(): JSX.Element {
  const behavior = useSubmitKeyBehavior();
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (step === 0) return;
    event.preventDefault();
    const at = SUBMIT_CHOICES.findIndex((choice) => choice.id === behavior);
    const next = (at + step + SUBMIT_CHOICES.length) % SUBMIT_CHOICES.length;
    const choice = SUBMIT_CHOICES[next];
    if (choice === undefined) return;
    setSubmitKeyBehavior(choice.id);
    refs.current[next]?.focus();
  };
  return (
    <PrefRow
      name="Enter key"
      hint="Shift+Enter always adds a new line."
      more={<p>Shift+Enter always inserts a newline; Ctrl/Cmd+Enter always sends.</p>}
      seam="data-vex-settings-enter"
    >
      <div
        className="vex-prf-choice"
        role="radiogroup"
        aria-label="Enter key behavior"
        onKeyDown={onKeyDown}
      >
        {SUBMIT_CHOICES.map(({ id, label }, index) => {
          const chosen = behavior === id;
          return (
            <button
              key={id}
              ref={(node) => {
                refs.current[index] = node;
              }}
              type="button"
              role="radio"
              aria-checked={chosen}
              tabIndex={chosen ? 0 : -1}
              className="vex-prf-choice__opt"
              data-vex-submit-choice={id}
              onClick={() => setSubmitKeyBehavior(id)}
            >
              <LineCheck size={14} className="vex-prf-choice__tick" />
              {label}
            </button>
          );
        })}
      </div>
    </PrefRow>
  );
}

/**
 * How a session's permission works. It is chosen per session in the New
 * session dialog and locked once the session exists, so this is a line, not
 * a setting: it offers no control. Its More key keeps the full Restricted and
 * Full access words.
 */
function SessionPermissionLine(): JSX.Element {
  const { key, panel } = useMore("session permission", (
    <>
      <p>
        <span className="vex-prf-em">Session permission</span> is chosen per session.
      </p>
      <p>
        <span className="vex-prf-em">Restricted</span>: funds require approval. Vex asks before
        every transaction and nothing signs until you approve.
      </p>
      <p>
        <span className="vex-prf-em">Full access</span>: Vex runs approved tools without asking each
        time, including moves of funds. Mode and permission are locked once the session is created.
      </p>
    </>
  ));
  return (
    <div className="vex-prf-line" data-vex-settings-permission="">
      <div className="vex-prf-row__hintline">
        <p className="vex-prf-row__hint">Each chat picks Restricted or Full access when it starts.</p>
        {key}
      </div>
      {panel}
    </div>
  );
}

/**
 * What to tell the user when the OS will not show Vex's notifications, and
 * where to allow them; `null` when nothing says it is refusing. macOS tells an
 * app nothing about its Notifications setting, so on a Mac "available" is a
 * guess: the switch's words name where to look instead.
 */
export function notificationOsLine(status: NotificationStatus | null): string | null {
  if (status === null || status.os === "available") return null;
  if (status.os === "unsupported") {
    return "This system cannot show notifications, so what waits for you shows only inside Vex.";
  }
  switch (status.platform) {
    case "mac":
      return "macOS is blocking notifications from Vex. To allow them, open System Settings > Notifications > Vex and turn on Allow notifications.";
    case "windows":
      return "Windows is blocking notifications from Vex. To allow them, open Settings > System > Notifications, turn notifications on and turn Vex on.";
    case "linux":
      return "Your desktop is blocking notifications from Vex. Allow them for Vex in your desktop's notification settings.";
  }
}

const NEEDS_YOU_HELP =
  "Show a system notification when an approval, a question or a stopped mission waits for you and Vex is in the background, and once more when an approval is 10 minutes from expiring. It never names the chat, the amount or the token, and it only opens Vex.";

/** macOS tells an app nothing about its Notifications setting, so a Mac
 * always shows where to allow them, under the group. */
const MAC_ALLOW_HINT = "If none appear, allow Vex in System Settings > Notifications.";

function MacAllowHint(): JSX.Element | null {
  const status = useNotificationOsStatus();
  if (status?.platform !== "mac") return null;
  return (
    <div className="vex-prf-line" data-vex-settings-notify-mac-hint="">
      <p className="vex-prf-row__hint">{MAC_ALLOW_HINT}</p>
    </div>
  );
}

/**
 * Vex needs you: main raises the notification from the same reads the Needs
 * you list counts, so it never says more is waiting than the app does. Main
 * keeps the setting; until it answers the switch shows on, the default. A
 * refusal from the OS is said under it, with where to allow them.
 */
function NeedsYouNotificationsRow(): JSX.Element {
  const { enabled, busy, setEnabled } = useNeedsYouOsSetting();
  const status = useNotificationOsStatus();
  const line = notificationOsLine(status);
  return (
    <SwitchRow
      name="When Vex needs you"
      hint="An approval, a question or a stopped mission is waiting."
      more={<p>{NEEDS_YOU_HELP}</p>}
      note={
        line === null ? null : (
          <p className="vex-prf-row__alert" role="status" data-vex-settings-notify-os={status?.os}>
            {line}
          </p>
        )
      }
      enabled={enabled}
      onToggle={() => {
        if (!busy) setEnabled(!enabled);
      }}
      seam="data-vex-settings-needs-you-notifications"
    />
  );
}

/** The Needs you count on the Dock (macOS) or on the taskbar button (Windows). */
function NeedsYouBadgeRow(): JSX.Element {
  const { enabled, busy, setEnabled } = useNeedsYouBadgeSetting();
  return (
    <SwitchRow
      name="Count on the app icon"
      hint="How many things wait for you, on the Dock or taskbar."
      more={
        <p>
          The number of things waiting for you, on Vex&apos;s icon in the Dock or on the taskbar.
          It clears when nothing waits.
        </p>
      }
      enabled={enabled}
      onToggle={() => {
        if (!busy) setEnabled(!enabled);
      }}
      seam="data-vex-settings-needs-you-badge"
    />
  );
}

/** A turn finished while the window was unfocused (the uiStore's own switch). */
function NotificationsRow(): JSX.Element {
  const enabled = useUiStore((state) => state.notificationsEnabled);
  const setNotificationsEnabled = useUiStore((state) => state.setNotificationsEnabled);
  return (
    <SwitchRow
      name="Turn finished"
      hint="Notify when a turn finishes while the window is unfocused."
      enabled={enabled}
      onToggle={() => setNotificationsEnabled(!enabled)}
      seam="data-vex-settings-notifications"
    />
  );
}

/**
 * Price alerts (F01): an OS notification when an alert fires and no Vex window
 * is focused. Main keeps the setting, because main raises the notification;
 * the in-app notice always shows. Until main answers, the switch shows on,
 * the default.
 */
function PriceAlertNotificationsRow(): JSX.Element {
  const { enabled, busy, setEnabled } = usePriceAlertsOsSetting();
  return (
    <SwitchRow
      name="Price alerts"
      hint="When a price alert fires and Vex is in the background."
      more={
        <p>
          Show a system notification when a price alert fires and Vex is in the background. While
          the vault is locked it says only that an alert fired.
        </p>
      }
      enabled={enabled}
      onToggle={() => {
        if (!busy) setEnabled(!enabled);
      }}
      seam="data-vex-settings-price-alert-notifications"
    />
  );
}

/**
 * Followed wallets: an OS notification when a followed wallet makes new
 * transactions and no Vex window is focused. Main keeps the setting, because
 * main raises the notification; the in-app notice always shows.
 */
function WalletActivityNotificationsRow(): JSX.Element {
  const { enabled, busy, setEnabled } = useWalletActivityOsSetting();
  return (
    <SwitchRow
      name="Wallet activity"
      hint="When a wallet you follow makes new transactions."
      more={
        <p>
          Show a system notification when a wallet you follow makes new transactions and Vex is in
          the background. While the vault is locked it says only that a followed wallet moved.
        </p>
      }
      enabled={enabled}
      onToggle={() => {
        if (!busy) setEnabled(!enabled);
      }}
      seam="data-vex-settings-wallet-activity-notifications"
    />
  );
}

function TerminalPasteWarningRow(): JSX.Element {
  const enabled = useUiStore((state) => state.terminalPasteWarning);
  const setEnabled = useUiStore((state) => state.setTerminalPasteWarning);
  return (
    <SwitchRow
      name="Multi-line paste warning"
      hint="Ask before pasting several lines into the terminal."
      more={
        <p>
          Ask before pasting multiple lines when the terminal program does not handle bracketed
          paste.
        </p>
      }
      enabled={enabled}
      onToggle={() => setEnabled(!enabled)}
      seam="data-vex-settings-terminal-paste"
    />
  );
}

export function SettingsPreferences(): JSX.Element {
  return (
    <section
      aria-label="Preferences"
      className="vex-prefs"
      data-vex-settings-section="preferences"
      data-vex-settings-preferences
    >
      <SettingsHead
        title="Preferences"
        status={null}
        lead="How Vex looks and behaves on this machine."
      />
      <div className="vex-prf">
        <PrefSection title="Appearance" seam="data-vex-prefs-appearance">
          <ShowVexRow />
        </PrefSection>
        <PrefSection title="Chat" seam="data-vex-prefs-chat" foot={<SessionPermissionLine />}>
          <SubmitKeyRow />
        </PrefSection>
        <PrefSection title="Notifications" seam="data-vex-prefs-notifications" group foot={<MacAllowHint />}>
          <NeedsYouNotificationsRow />
          <NeedsYouBadgeRow />
          <NotificationsRow />
          <PriceAlertNotificationsRow />
          <WalletActivityNotificationsRow />
        </PrefSection>
        <PrefSection title="Studio" seam="data-vex-prefs-studio">
          <TerminalPasteWarningRow />
        </PrefSection>
      </div>
    </section>
  );
}
