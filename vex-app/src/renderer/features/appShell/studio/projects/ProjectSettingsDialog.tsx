/**
 * THE PROJECT SCOPE EDITOR: permission, wallets, coding agents.
 *
 * Everything the creator collects except the name, which is immutable (the slug
 * is derived from it and it IS the directory under the projects root; see the
 * DTO's `rootPath` note).
 *
 * ## Optimistic concurrency is the point of this dialog
 *
 * `expectedScopeVersion` is carried from the project this dialog LOADED, not
 * re-read at submit. Re-reading it would defeat the mechanism entirely: the
 * whole purpose is to refuse an edit composed against a project that has since
 * changed, and a version fetched a millisecond before the write would always
 * match.
 *
 * ## `projects.scope_conflict` is NEVER auto-retried
 *
 * `useUpdateProjectScope` sets `retry: false` and this dialog adds the second
 * half of that contract: a conflict switches to its own pane with its own copy
 * and offers a RELOAD, never a resubmit. The expected version was consumed by
 * the attempt, so pressing Save again would either conflict identically or
 * re-apply an intent the user composed against a project that no longer looks
 * like that. The reload refetches, reseeds the form from what is actually
 * stored, and the user makes the choice again with the current facts in front
 * of them. Nothing is resent on the user's behalf.
 *
 * The RELOAD WINDOW is part of that contract and has its own state. Clearing
 * the conflict before awaiting the refetch put the stale form and its enabled
 * Save back on screen for the length of an IPC roundtrip, which is a second
 * submission against the version the first one already consumed. So the pane
 * stays mounted through an explicit `reloading` state and the fresh row
 * replaces the draft in one transition.
 *
 * ## Every render outcome is surfaced
 *
 * A scope edit rewrites files in the user's repository. `updateScope` returns
 * `{ project, render }` and the render half is shown in full through
 * `RenderOutcomePanel` before the dialog closes - a green "Saved" over a
 * refused config would be the exact lie `projectUpdateScopeResultSchema`'s
 * "ONE RESULT, TWO FACTS" note exists to prevent.
 *
 * ## Full access and the spending limits
 *
 * Changing a project to Full access while the spending limits were never
 * confirmed first shows "Spending limits for Full access"
 * (`useFullAccessSpendGate`, owner decision 2026-12-14); the draft becomes
 * Full access only once they are confirmed, and Cancel leaves it as it was.
 * A save that grants Full access is held the same way. A project that is
 * already Full access is not asked again. Main has the last word: if it
 * still answers `spend.confirmation_required`, the same confirmation opens
 * instead of an error and the same save is sent again once it is written.
 * The gate's dialogs are this dialog's siblings, never inside its form.
 *
 * ## A stored selection is sanitized on load
 *
 * An agent selection stored while an agent was supported is dropped from the
 * FORM if that agent is unsupported today. Keeping it checked would let the
 * next save resend a choice the user cannot see themselves making, and the
 * installer would answer `unsupported` for it forever. The DROP is visible: the
 * form becomes dirty against the stored value, so the user is shown that
 * something changed rather than having it happen behind the Save button.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
} from "react";
import type {
  ProjectDto,
  ProjectUpdateScopeInput,
} from "@shared/schemas/projects.js";
import type { SessionPermission } from "@shared/schemas/sessions.js";
import type { StudioAgentId } from "@shared/schemas/studio-agent-ids.js";
import type {
  StudioProjectRefreshFailure,
  StudioRenderOutcome,
} from "@shared/schemas/studio-installer.js";
import { Button } from "../../../../components/ui/button.js";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPinnedSlot,
  DialogTitle,
} from "../../../../components/ui/dialog.js";
import { useLiveAnnouncer } from "../../../../components/ui/live-region.js";
import { SubmitError } from "../../../../components/ui/submit-error.js";
import { useProject, useUpdateProjectScope } from "../../../../lib/api/projects.js";
import { useAvailableWallets } from "../../../../lib/api/wallet-inventory.js";
import type { WalletSelectOption } from "../../SessionWalletSelect.js";
import { FullAccessConsent } from "./FullAccessConsent.js";
import {
  orderedAgents,
  ProjectAgentFieldset,
  ProjectPermissionFieldset,
  ProjectWalletFieldset,
  selectedWalletLabels,
} from "./ProjectScopeFields.js";
import { RenderOutcomePanel } from "./RenderOutcomePanel.js";
import {
  isSpendConfirmationRequired,
  useFullAccessSpendGate,
} from "../../../spend/FullAccessSpendGate.js";
import { SELECTABLE_STUDIO_AGENT_IDS } from "./studio-agent-catalogue.js";
import {
  PROJECT_CANCEL,
  PROJECT_CLOSE,
  PROJECT_SCOPE_CONFLICT_BODY,
  PROJECT_SCOPE_CONFLICT_RELOAD,
  PROJECT_SCOPE_CONFLICT_RELOADING,
  PROJECT_SCOPE_CONFLICT_TITLE,
  PROJECT_SETTINGS_LOADING,
  PROJECT_SETTINGS_PENDING,
  PROJECT_SETTINGS_SUBMIT,
  PROJECT_SETTINGS_TITLE,
  PROJECT_SETTINGS_UNCHANGED,
  PROJECT_SETTINGS_UNREADABLE,
  projectFolderLine,
  renderReportAnnouncement,
} from "./projects-copy.js";

/**
 * The wire code main refuses a stale edit with. Compared against
 * `result.error.code`, which is where a refusal's identity lives; the message
 * is for the human and the code is for the branch.
 */
export const SCOPE_CONFLICT_CODE = "projects.scope_conflict";

/**
 * Where this dialog stands with respect to a REFUSED save.
 *
 * A discriminated state rather than a boolean pair (rule 08): `reloading` is
 * not "conflict, plus a spinner somewhere". It is the window in which the
 * consumed scope version is gone and the fresh one has not arrived, and the
 * editable form must not EXIST in it - a Save pressed there would carry the
 * version the refused attempt already spent. Modelling it as
 * `conflict === false && draft === stale` was exactly the defect.
 */
type ScopeConflictState =
  | { readonly kind: "none" }
  | { readonly kind: "conflict" }
  | { readonly kind: "reloading" };

/** The form's editable state. Exactly the fields `updateScope` accepts. */
interface ScopeDraft {
  readonly permission: SessionPermission;
  readonly evmWalletId: string | null;
  readonly solanaWalletId: string | null;
  readonly agents: readonly StudioAgentId[];
}

export interface ProjectSettingsDialogProps {
  /** `null` closes the dialog. */
  readonly projectId: string | null;
  readonly onClose: () => void;
}

export function ProjectSettingsDialog({
  projectId,
  onClose,
}: ProjectSettingsDialogProps): JSX.Element {
  const open = projectId !== null;
  const projectQuery = useProject(projectId);
  const updateMutation = useUpdateProjectScope();
  const walletsQuery = useAvailableWallets();
  const inventory =
    walletsQuery.data?.ok === true
      ? walletsQuery.data.data
      : { evm: [], solana: [] };

  const project: ProjectDto | null =
    projectQuery.data !== undefined && projectQuery.data.ok
      ? projectQuery.data.data
      : null;

  const [draft, setDraft] = useState<ScopeDraft | null>(null);
  const spendGate = useFullAccessSpendGate();
  /**
   * The Full-access grant in the CURRENT draft has been acknowledged.
   *
   * Same contract as the creator's: bound to the proposal the strip prints, so
   * every edit to the permission or the wallets drops it, and it is dropped
   * again whenever the form is re-seeded (a reload after a conflict, or the
   * fresh row a save returns). Never persisted - a project that is already Full
   * access still asks before it is saved as Full access again, because a save is
   * what re-states the grant to main.
   */
  const [fullAccessAcknowledged, setFullAccessAcknowledged] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [conflictState, setConflictState] = useState<ScopeConflictState>({
    kind: "none",
  });
  const [render, setRender] = useState<StudioRenderOutcome | null>(null);
  /**
   * The save COMMITTED and main could not read the project back. The row this
   * dialog reseeds itself from is then the committed one, whose file status may
   * already be behind, so the report says so rather than presenting it as
   * current.
   */
  const [refreshFailure, setRefreshFailure] =
    useState<StudioProjectRefreshFailure | null>(null);
  /**
   * Single-flight for the reload. The disabled button is the affordance; this
   * is the guard, because a keyboard repeat or a re-render racing the state
   * update must not put two reads in flight against one conflict.
   */
  const reloadingRef = useRef(false);
  /** Announced from the submit path; see `components/ui/live-region.tsx`. */
  const { announce, region: liveRegion } = useLiveAnnouncer();

  /** The conflict pane is on screen: as a refusal, or mid-reload. */
  const showingConflict = conflictState.kind !== "none";
  const reloading = conflictState.kind === "reloading";

  /**
   * The scope version this dialog is editing AGAINST.
   *
   * Captured with the draft rather than read from `project` at submit time.
   * The query cache is reseeded by every sibling mutation, so reading it later
   * would silently adopt a version this form's values were never composed
   * against - which is the stale write `expectedScopeVersion` exists to refuse.
   */
  const [editingVersion, setEditingVersion] = useState<number | null>(null);

  /** Seed the form from a loaded project. The one place a draft is born. */
  const seedFrom = useCallback((loaded: ProjectDto): void => {
    const selectable = new Set(SELECTABLE_STUDIO_AGENT_IDS);
    // A fresh draft is a fresh proposal, so any acknowledgement given for the
    // previous one goes with it.
    setFullAccessAcknowledged(false);
    setDraft({
      permission: loaded.permission,
      evmWalletId: loaded.wallets.evm?.id ?? null,
      solanaWalletId: loaded.wallets.solana?.id ?? null,
      agents: orderedAgents(
        new Set(loaded.agents.filter((id) => selectable.has(id))),
      ),
    });
    setEditingVersion(loaded.scopeVersion);
  }, []);

  // Seed once per opening, and NOT on every cache reseed: re-seeding while the
  // user is editing would silently discard their unsaved choices.
  useEffect(() => {
    if (!open) {
      setDraft(null);
      setEditingVersion(null);
      setFullAccessAcknowledged(false);
      setSubmitError(null);
      setConflictState({ kind: "none" });
      setRender(null);
      setRefreshFailure(null);
      reloadingRef.current = false;
      return;
    }
    if (draft !== null || project === null) return;
    seedFrom(project);
  }, [draft, open, project, seedFrom]);

  /**
   * The STORED scope, in the same normal form the draft is held in.
   *
   * Ordered through `orderedAgents` so a stored roster written in click order
   * does not read as an edit, but NOT filtered by supportability - that is the
   * whole point. The draft drops an agent that is unsupported today, so the
   * comparison then reports the form as dirty and the user SEES that the
   * selection changed instead of it happening behind the Save button.
   */
  const stored: ScopeDraft | null = useMemo(() => {
    if (project === null) return null;
    return {
      permission: project.permission,
      evmWalletId: project.wallets.evm?.id ?? null,
      solanaWalletId: project.wallets.solana?.id ?? null,
      agents: orderedAgents(new Set(project.agents)),
    };
  }, [project]);

  const dirty =
    draft !== null && stored !== null && !sameScope(draft, stored);
  const pending = updateMutation.isPending;
  /**
   * A SAVE HAS BEEN ANSWERED and its answer is still on screen: the render
   * report, or the refusal that took its place. Both are the reply to the Save
   * the user pressed, and neither is cleared by editing the form again - only a
   * fresh submit, a conflict reload or reopening the dialog takes one down.
   */
  const outcomeOnScreen = render !== null || submitError !== null;
  /**
   * THE IDLE SENTENCE'S OWN STATE (rule 08: idle, loading, success, failure).
   *
   * "Nothing has changed yet" is true only against the SAVED values, and after
   * a save the form is re-seeded from them - so the sentence became true again
   * the instant the report of that save appeared and printed a stale idle
   * prompt over a fresh outcome (live test 2026-09-03, A4, shot 38). It belongs
   * to the idle state alone: no unsaved edit AND no answer standing. Same rule
   * deepseek's approval surfaces keep - the outcome replaces the prompt, and
   * the prompt never lingers over the outcome - and the same one VS Code's
   * settings editor keeps by clearing `pendingSettingUpdate` on the resolved
   * write and re-deriving the modified label from the CONFIGURED value
   * (`settingsEditor2.ts`, `updateChangedSetting` / `updateModifiedLabelForKey`).
   */
  const showUnchangedNotice = !dirty && !outcomeOnScreen;
  /** The scope this form would SAVE grants Full access. */
  const grantingFullAccess = draft !== null && draft.permission === "full";
  const consentMissing = grantingFullAccess && !fullAccessAcknowledged;
  const walletLabels =
    draft === null
      ? []
      : selectedWalletLabels(
          draft.evmWalletId,
          draft.solanaWalletId,
          inventory.evm,
          inventory.solana,
        );

  /**
   * The one funnel every edit passes through, so an acknowledgement cannot
   * survive a change to the proposal it was given for.
   *
   * Compared field by field rather than dropped unconditionally: toggling an
   * AGENT is not a change to what the strip states, and re-asking for the grant
   * because the user checked a coding agent would teach them to tick the box
   * without reading it.
   */
  const applyDraft = useCallback(
    (next: ScopeDraft): void => {
      if (
        draft === null ||
        draft.permission !== next.permission ||
        draft.evmWalletId !== next.evmWalletId ||
        draft.solanaWalletId !== next.solanaWalletId
      ) {
        setFullAccessAcknowledged(false);
      }
      setDraft(next);
    },
    [draft],
  );

  /**
   * A change INTO Full access passes the spending limits' first
   * confirmation; every other edit applies at once.
   */
  const applyGatedDraft = useCallback(
    (next: ScopeDraft): void => {
      if (next.permission === "full" && draft !== null && draft.permission !== "full") {
        spendGate.choose("full", () => applyDraft(next));
        return;
      }
      applyDraft(next);
    },
    [applyDraft, draft, spendGate],
  );

  /**
   * Leave the conflict by READING THE PROJECT AGAIN.
   *
   * Seeded from the refetch's OWN result, not by clearing the draft and letting
   * the seeding effect run. Clearing was the first version and it was wrong:
   * the effect fires immediately, the query cache still holds the row this
   * dialog loaded, so the form re-seeded from the STALE project and the fresh
   * read that arrived a moment later found a non-null draft and did nothing.
   * The user was then editing the same stale values again, against the same
   * consumed version, with a dialog that claimed it had reloaded.
   *
   * So the draft is held until the new row is in hand and replaced in one step.
   */
  const reload = useCallback(async (): Promise<void> => {
    if (reloadingRef.current) return;
    reloadingRef.current = true;
    // The pane STAYS. Only the fresh row may take it down, and until it lands
    // there is no form on screen and therefore no Save to press.
    setConflictState({ kind: "reloading" });
    try {
      const outcome = await projectQuery.refetch();
      const result = outcome.data;
      if (result === undefined || !result.ok || result.data === null) {
        // The read failed, or the project is gone. Drop the draft rather than
        // leave the form editable against a row Vex could not confirm; the body
        // then renders the unreadable or loading state, which is the truth.
        setDraft(null);
        setEditingVersion(null);
        setSubmitError(null);
        setRender(null);
        setRefreshFailure(null);
        setConflictState({ kind: "none" });
        return;
      }
      // ONE transition out of the conflict: the fresh row seeds the draft and
      // the version, and the pane comes down in the same commit. React batches
      // these, so no render ever shows the form before it is reseeded.
      seedFrom(result.data);
      setSubmitError(null);
      setRender(null);
      setRefreshFailure(null);
      setConflictState({ kind: "none" });
    } finally {
      reloadingRef.current = false;
    }
  }, [projectQuery, seedFrom]);

  /**
   * Send one save. Main's `spend.confirmation_required` opens the spending
   * limits' confirmation instead of an error, and the same save (the same
   * version) goes again once they are confirmed; nothing was written, so the
   * version is still the one this form edits.
   */
  const save = useCallback(
    async (input: ProjectUpdateScopeInput): Promise<void> => {
      setSubmitError(null);
      setRender(null);
      setRefreshFailure(null);
      const result = await updateMutation.mutateAsync(input);
      if (!result.ok) {
        if (isSpendConfirmationRequired(result.error)) {
          spendGate.confirmAfterRefusal(() => {
            void save(input);
          });
          return;
        }
        if (result.error.code === SCOPE_CONFLICT_CODE) {
          // ITS OWN PANE, and no resubmit. See the module note.
          setConflictState({ kind: "conflict" });
          // The pane REPLACES the form, so a screen-reader user whose focus is
          // still on the Save button that just vanished is told why.
          announce("error", PROJECT_SCOPE_CONFLICT_BODY);
          return;
        }
        setSubmitError(result.error.message);
        announce("error", result.error.message);
        return;
      }
      // The write landed. The dialog stays open on the render report: the save
      // succeeded AND some file may have been refused, and both are true.
      setRender(result.data.render);
      setRefreshFailure(result.data.refreshFailure);
      seedFrom(result.data.project);
      announce(
        result.data.render.runFailure !== null ? "error" : "info",
        renderReportAnnouncement(result.data.render),
      );
    },
    [announce, seedFrom, spendGate, updateMutation],
  );

  const onSubmit = useCallback(
    async (event: React.FormEvent<HTMLFormElement>): Promise<void> => {
      event.preventDefault();
      if (
        // The conflict pane renders no Save, but the FORM is still mounted
        // under it and a stray submit (an Enter, a queued event) would carry
        // the version the refused attempt already consumed. The guard lives
        // here because this is where the version is spent, not in the markup
        // that happens to hide the button.
        conflictState.kind !== "none" ||
        draft === null ||
        editingVersion === null ||
        projectId === null ||
        !dirty ||
        pending
      ) {
        return;
      }
      // THE GATE, where the wire input is built. Same reasoning as the
      // creator's: the disabled Save is the affordance, this is the rule.
      if (draft.permission === "full" && !fullAccessAcknowledged) return;
      // A save INTO Full access also waits for the spending limits' first
      // confirmation; the draft already says Full access, so there is
      // nothing to apply once it is given.
      if (
        project?.permission !== "full" &&
        spendGate.holdSubmit(draft.permission, () => undefined)
      ) {
        return;
      }
      await save({
        projectId,
        expectedScopeVersion: editingVersion,
        permission: draft.permission,
        wallets: { evm: draft.evmWalletId, solana: draft.solanaWalletId },
        agents: [...draft.agents],
      });
    },
    [
      conflictState.kind,
      dirty,
      draft,
      editingVersion,
      fullAccessAcknowledged,
      pending,
      project,
      projectId,
      save,
      spendGate,
    ],
  );

  return (
    <>
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="max-w-2xl" closeOnBackdropClick={false}>
        <form onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col">
          <DialogHeader className="gap-1.5 px-8 py-5">
            <DialogTitle>
              {showingConflict
                ? PROJECT_SCOPE_CONFLICT_TITLE
                : PROJECT_SETTINGS_TITLE}
            </DialogTitle>
            <DialogDescription>
              {showingConflict
                ? PROJECT_SCOPE_CONFLICT_BODY
                : project === null
                  ? PROJECT_SETTINGS_LOADING
                  : projectFolderLine(project.displayPath)}
            </DialogDescription>
          </DialogHeader>

          {/* THE CONSEQUENCE of the scope this form would save, above the
            * scroll region. Suppressed under the conflict pane: nothing can be
            * saved there, so a strip about a grant would describe an action the
            * dialog is refusing to perform. */}
          {!showingConflict && grantingFullAccess ? (
            <FullAccessConsent
              displayPath={project?.displayPath ?? null}
              walletLabels={walletLabels}
              acknowledged={fullAccessAcknowledged}
              disabled={pending}
              onAcknowledgedChange={setFullAccessAcknowledged}
            />
          ) : null}

          <DialogBody className="gap-6 px-8">
            {showingConflict ? null : <SettingsBody
              project={project}
              projectId={projectId}
              queryFailed={
                projectQuery.data !== undefined && !projectQuery.data.ok
              }
              draft={draft}
              pending={pending}
              inventory={inventory}
              showUnchangedNotice={showUnchangedNotice}
              onDraftChange={applyGatedDraft}
            />}

          </DialogBody>

          {liveRegion}

          {/* PINNED, outside the body's scroll: the refusal and the render
            * report answer the Save the user just pressed, and as the body's
            * last children they were painted below the fold of a form taller
            * than the dialog. */}
          {!showingConflict && (submitError !== null || render !== null) ? (
            <DialogPinnedSlot className="px-8">
              <SubmitError submitError={submitError} />
              {render !== null ? (
                <RenderOutcomePanel render={render} refreshFailure={refreshFailure} />
              ) : null}
            </DialogPinnedSlot>
          ) : null}

          <DialogFooter className="px-8">
            {showingConflict ? (
              <>
                <Button type="button" variant="quiet" onClick={onClose}>
                  {PROJECT_CLOSE}
                </Button>
                <Button
                  type="button"
                  onClick={() => void reload()}
                  disabled={reloading}
                  autoFocus
                >
                  {reloading
                    ? PROJECT_SCOPE_CONFLICT_RELOADING
                    : PROJECT_SCOPE_CONFLICT_RELOAD}
                </Button>
              </>
            ) : (
              <>
                <Button
                  type="button"
                  variant="quiet"
                  onClick={onClose}
                  disabled={pending}
                >
                  {PROJECT_CANCEL}
                </Button>
                <Button
                  type="submit"
                  disabled={!dirty || consentMissing || pending}
                >
                  {pending ? PROJECT_SETTINGS_PENDING : PROJECT_SETTINGS_SUBMIT}
                </Button>
              </>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    {spendGate.dialog}
    </>
  );
}

function SettingsBody({
  project,
  projectId,
  queryFailed,
  draft,
  pending,
  inventory,
  showUnchangedNotice,
  onDraftChange,
}: {
  readonly project: ProjectDto | null;
  readonly projectId: string | null;
  readonly queryFailed: boolean;
  readonly draft: ScopeDraft | null;
  readonly pending: boolean;
  readonly inventory: {
    readonly evm: readonly WalletSelectOption[];
    readonly solana: readonly WalletSelectOption[];
  };
  /** The form is idle: nothing edited, and no answer to a Save on screen. */
  readonly showUnchangedNotice: boolean;
  readonly onDraftChange: (next: ScopeDraft) => void;
}): JSX.Element | null {
  // Four reachable states, not one: still loading, the read failed, the read
  // succeeded with NULL (a stale row the caller was holding), and the form.
  // Collapsing them would report a deleted project as a loading spinner.
  if (projectId === null) return null;
  if (queryFailed) {
    // Ink, never red: a read that failed is a sentence, not a hue.
    return (
      <p role="alert" className="text-[14px] leading-[1.45] text-ink-primary">
        {PROJECT_SETTINGS_UNREADABLE}
      </p>
    );
  }
  if (project === null || draft === null) {
    return (
      <p role="status" className="text-[14px] leading-[1.45] text-ink-tertiary">
        {PROJECT_SETTINGS_LOADING}
      </p>
    );
  }

  return (
    <>
      <ProjectPermissionFieldset
        permission={draft.permission}
        onPermissionChange={(permission) =>
          onDraftChange({ ...draft, permission })
        }
      />
      <ProjectWalletFieldset
        evmWalletId={draft.evmWalletId}
        solanaWalletId={draft.solanaWalletId}
        evmOptions={inventory.evm}
        solanaOptions={inventory.solana}
        onEvmChange={(evmWalletId) => onDraftChange({ ...draft, evmWalletId })}
        onSolanaChange={(solanaWalletId) =>
          onDraftChange({ ...draft, solanaWalletId })
        }
      />
      <ProjectAgentFieldset
        agents={draft.agents}
        onAgentsChange={(agents) => onDraftChange({ ...draft, agents })}
        disabled={pending}
      />
      {/* THE IDLE SENTENCE, and only in the idle state. Beside a dirty form it
        * would contradict the enabled Save button sitting under it; over a
        * render report it would say nothing had changed above the account of
        * what Vex just changed. See `showUnchangedNotice` at the owner. */}
      {showUnchangedNotice ? (
        <p className="text-[12.5px] leading-[1.45] text-ink-tertiary">
          {PROJECT_SETTINGS_UNCHANGED}
        </p>
      ) : null}
    </>
  );
}

/** Value equality over the four editable fields. Agents compare as a SEQUENCE
 * because both sides are held in canonical roster order (`orderedAgents`), so
 * a positional compare is a set compare here and is cheaper to read. */
function sameScope(a: ScopeDraft, b: ScopeDraft): boolean {
  return (
    a.permission === b.permission &&
    a.evmWalletId === b.evmWalletId &&
    a.solanaWalletId === b.solanaWalletId &&
    a.agents.length === b.agents.length &&
    a.agents.every((id, index) => id === b.agents[index])
  );
}
