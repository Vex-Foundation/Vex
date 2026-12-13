/**
 * Composer model resolution (F06): which model the composer shows, and which
 * pick its next send carries.
 *
 * The model is, in order: the PENDING pick from the composer's model menu
 * (`uiStore.modelPickBySession`, carried by the next send and cleared after
 * it succeeds), the session's own model (`sessions.getModel`, `source:
 * "session"`), or the configured default (`isDefault` in the models list).
 *
 * THE WELCOME picks too. With no session to key it on, its pick is
 * `uiStore.welcomeModelPick`: a Send snapshots it into the create hand-off,
 * main checks it before the chat is written, and the new chat's first turn
 * carries it (`composer-submit.ts`). A mission created from the welcome never
 * takes it (`SessionCreator`).
 *
 * `canPick` is true on the welcome and for a resolved AGENT session: a
 * mission's model is its accepted contract's, so a mission session shows the
 * name and no menu, and main strips a pick for one regardless.
 *
 * THE SOURCE (VEX Cloud's per-chat key). A pick may carry the source it runs
 * on: one of the user's saved keys by id, or Vex Inference; none is the
 * default. The source is, in the same order: the pending pick's, the
 * session's own (`pickSource`), or the default. The rows come from that
 * source's own list (`models.listAvailable` with it); while that list
 * cannot be read, the default's rows stand in so the menu can still open
 * and move the chat. A session whose saved source cannot run now reads as
 * the default with `staleSource` saying why (main reports it), until a pick
 * replaces it.
 */

import { useCallback } from "react";
import type { SessionListItem } from "@shared/schemas/sessions.js";
import {
  sameModelSource,
  type ModelOptionDto,
  type ModelSource,
  type SessionModelPick,
} from "@shared/schemas/models.js";
import { providerNameSchema } from "@shared/schemas/provider.js";
import { useSessionModel } from "../../lib/api/sessions.js";
import { useAvailableModels } from "../../lib/api/models.js";
import { defaultModelOption, findModelOption } from "../../lib/model-options.js";
import { useUiStore } from "../../stores/uiStore.js";

export interface ComposerModel {
  /** The model the next turn runs on, as far as the renderer knows. */
  readonly modelId: string | null;
  /** Its catalogue row (window, prices, reasoning), when the list has it. */
  readonly option: ModelOptionDto | null;
  /** The configured default's row. */
  readonly defaultOption: ModelOptionDto | null;
  /** Every pickable row, default first; empty until the list resolves. */
  readonly options: readonly ModelOptionDto[];
  /** The menu's pick waiting for the next send, or `null`. */
  readonly pendingPick: SessionModelPick | null;
  /** A resolved agent session: the menu may open. */
  readonly canPick: boolean;
  /** What the next turn runs on: a saved key or Vex Inference; `null` is the default. */
  readonly source: ModelSource | null;
  /** The session's saved source cannot run now, and why; `null` when it can or there is none. */
  readonly staleSource: StaleSource | null;
  /** Picks a row of `source`'s list (`null`: the default's). */
  readonly pick: (option: ModelOptionDto, source: ModelSource | null) => void;
}

export interface StaleSource {
  readonly source: ModelSource;
  readonly reason: "key_removed" | "key_unverified" | "signed_out";
}

export function useComposerModel(
  sessionId: string | null,
  activeSession: SessionListItem | null,
): ComposerModel {
  const sessionModelQuery = useSessionModel(sessionId);
  const pendingPick = useUiStore((s) =>
    sessionId === null ? s.welcomeModelPick : (s.modelPickBySession[sessionId] ?? null),
  );
  const setSessionModelPick = useUiStore((s) => s.setSessionModelPick);
  const clearSessionModelPick = useUiStore((s) => s.clearSessionModelPick);
  const setWelcomeModelPick = useUiStore((s) => s.setWelcomeModelPick);

  const sessionModel =
    sessionId !== null && sessionModelQuery.data?.ok === true
      ? sessionModelQuery.data.data
      : null;
  const sessionModelId =
    sessionModel !== null && sessionModel.source === "session" ? sessionModel.modelId : null;
  const sessionSource =
    sessionModel !== null && sessionModel.source === "session" ? (sessionModel.pickSource ?? null) : null;
  const staleSource: StaleSource | null =
    sessionModel !== null &&
    sessionModel.pickSource !== null &&
    sessionModel.pickSource !== undefined &&
    sessionModel.pickSourceStale !== null &&
    sessionModel.pickSourceStale !== undefined
      ? { source: sessionModel.pickSource, reason: sessionModel.pickSourceStale }
      : null;
  const source = pendingPick !== null ? (pendingPick.source ?? null) : sessionSource;

  const defaultQuery = useAvailableModels(null);
  const sourceQuery = useAvailableModels(source);
  // The default's rows stand in while the source's list cannot be read.
  const modelsData = sourceQuery.data?.ok === true ? sourceQuery.data : defaultQuery.data;
  const defaultOption = defaultModelOption(defaultQuery.data);
  const modelId = pendingPick?.modelId ?? sessionModelId ?? defaultOption?.modelId ?? null;
  const option = findModelOption(modelsData, modelId);
  const options = modelsData?.ok === true ? modelsData.data.models : [];
  const canPick = (sessionId === null || activeSession?.mode === "agent") && options.length > 0;

  const pick = useCallback(
    (next: ModelOptionDto, nextSource: ModelSource | null): void => {
      // Picking what the session already runs drops the pending pick
      // instead of re-sending it. A session whose saved source went stale
      // sends even the default, so the stale pick is replaced.
      const runs = sessionModelId ?? (sessionSource === null ? (defaultOption?.modelId ?? null) : null);
      const same = staleSource === null && sameModelSource(nextSource, sessionSource) && next.modelId === runs;
      if (same) {
        if (sessionId === null) setWelcomeModelPick(null);
        else clearSessionModelPick(sessionId);
        return;
      }
      // Every backend the list can name is pickable (OpenRouter, Vex
      // Inference, the user's own OpenAI-compatible key); main checks the
      // pick against its source's own list before the engine sees it.
      const parsed = providerNameSchema.safeParse(next.providerId);
      if (!parsed.success) return;
      const chosen: SessionModelPick = {
        provider: parsed.data,
        modelId: next.modelId,
        ...(nextSource === null ? {} : { source: nextSource }),
      };
      if (sessionId === null) setWelcomeModelPick(chosen);
      else setSessionModelPick(sessionId, chosen);
    },
    [
      sessionId,
      sessionModelId,
      sessionSource,
      staleSource,
      defaultOption,
      setSessionModelPick,
      clearSessionModelPick,
      setWelcomeModelPick,
    ],
  );

  return { modelId, option, defaultOption, options, pendingPick, canPick, source, staleSource, pick };
}
