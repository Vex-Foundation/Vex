/**
 * Runtime-mode slot for the shell's top-level dispatch: the Agent shell, the
 * Studio workspace, and the Lighter trading desk. `AppShell` mounts a
 * different sidebar / centre / rail for each value.
 *
 * Lighter is a DESK, not a place you leave the app in: the header toggle stays
 * Agent | Studio, the desk is entered from the BOOK rail (or "light it up") and
 * left through its own "← Agent" control.
 *
 * The mode is never persisted: every launch opens the Agent shell (owner
 * decision, 2026-12-13), whatever an older stored payload carries. Within a
 * session it moves freely between all three.
 */

export type RuntimeMode = "agent" | "studio" | "lighter";

/** The modes the desk's "← Agent" control can return to. */
export type PersistedRuntimeMode = Exclude<RuntimeMode, "lighter">;

export const DEFAULT_RUNTIME_MODE: RuntimeMode = "agent";

/**
 * The mode the desk records as its way back: the desk is never its own
 * return point, so a "lighter" (which `transitionRuntimeMode` never passes,
 * since entering the desk from the desk is a no-op) narrows to the Agent shell.
 */
export function persistRuntimeMode(mode: RuntimeMode): PersistedRuntimeMode {
  return mode === "lighter" ? "agent" : mode;
}

/**
 * The desk's ephemeral bookkeeping: where "← Agent" returns to, and the
 * session the desk falls back to when the shell brought none of its own.
 */
export interface LighterModeState {
  /** The mode to restore when the desk is left. */
  readonly lighterReturn: {
    readonly mode: PersistedRuntimeMode;
    readonly sessionId: string | null;
  } | null;
  /** The last session the desk was used with; only a COLD entry reads it. */
  readonly lighterSessionId: string | null;
}

/**
 * The state patch for a mode switch.
 *
 * THE CONVERSATION FOLLOWS THE TRADER. The desk used to park the shell's
 * session on the way in and swap its own one back, which made the agent and
 * the desk two separate correspondents: you asked the agent about a market,
 * opened the chart it was describing, and found a stranger in the rail. They
 * are one surface. A session carried in keeps its whole history, and the desk
 * rail hands it the environment, the market and the chart's own indicators on
 * top, so entering the desk ADDS what the agent can see instead of resetting
 * who it is.
 *
 * `lighterSessionId` survives as the COLD-entry fallback only: entering the
 * desk with nothing selected resumes the last session traded from, rather
 * than opening on the starters. Leaving keeps whatever is active - there is
 * one selection now, and it is the trader's.
 */
export function transitionRuntimeMode(
  state: LighterModeState & {
    readonly runtimeMode: RuntimeMode;
    readonly activeSessionId: string | null;
  },
  next: RuntimeMode,
): Partial<LighterModeState & { runtimeMode: RuntimeMode; activeSessionId: string | null }> {
  if (next === state.runtimeMode) return {};
  if (next === "lighter") {
    return {
      runtimeMode: "lighter",
      lighterReturn: {
        mode: persistRuntimeMode(state.runtimeMode),
        sessionId: state.activeSessionId,
      },
      // Carry the conversation in. Only an empty selection takes the desk's
      // own last session.
      activeSessionId: state.activeSessionId ?? state.lighterSessionId,
    };
  }
  if (state.runtimeMode === "lighter") {
    return {
      runtimeMode: next,
      lighterSessionId: state.activeSessionId,
      // The session leaves with the trader: it is the same conversation on
      // both sides, and dropping it here would be the old swap in reverse.
      activeSessionId: state.activeSessionId,
      lighterReturn: null,
    };
  }
  return { runtimeMode: next };
}
