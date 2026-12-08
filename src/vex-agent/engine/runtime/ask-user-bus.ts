/**
 * In-process ask-user event bus: the agent asked the user a question, or a
 * question it asked was settled.
 *
 * Shape-for-shape mirror of `launch-form-bus.ts`: same `Set<listener>`, same
 * idempotent unsubscribe, same misbehaving-listener isolation, same exported
 * singleton. The `vex-app` main process subscribes through the agent bridges
 * and tells the windows to re-read.
 *
 * ## Why this is its OWN bus
 *
 * A question parks a turn the same way a launch form does, but it is not a
 * launch: a different row, a different card, a different subscriber. Sending
 * it on the launch bus would make the launch dialog re-read for a question,
 * and would tie a money-path surface to a feature that never moves money.
 *
 * ## The payload is METADATA ONLY
 *
 * Ids, a kind and a timestamp. The questions, the options and the answers stay
 * in `ask_user_requests`: the renderer treats an event purely as a signal to
 * re-read, with the database as the source of truth. Question text is
 * model-written, and nothing model-written rides the wire.
 *
 * ## POST-COMMIT EMIT CONTRACT, binding on every producer
 *
 * Producers emit ONLY AFTER the transaction that wrote the row they announce
 * has COMMITTED. The renderer re-reads that row; an emit inside the
 * transaction would race the read to a row it cannot see yet.
 */

export const ASK_USER_EVENT_TYPE = "engine.ask_user" as const;

/**
 * `requested`: a turn parked on a new question.
 * `settled`: a question was answered, skipped, expired or dismissed.
 */
export type AskUserEventKind = "requested" | "settled";

export interface AskUserEvent {
  readonly type: typeof ASK_USER_EVENT_TYPE;
  readonly sessionId: string;
  readonly requestId: string;
  readonly kind: AskUserEventKind;
  readonly occurredAt: string;
}

export type AskUserListener = (event: AskUserEvent) => void;

export class AskUserBus {
  private readonly listeners = new Set<AskUserListener>();

  emit(event: AskUserEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // a misbehaving listener must not poison the rest of the bus
      }
    }
  }

  subscribe(listener: AskUserListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  size(): number {
    return this.listeners.size;
  }

  clear(): void {
    this.listeners.clear();
  }
}

export const askUserBus = new AskUserBus();

function emitAskUser(kind: AskUserEventKind, input: {
  readonly sessionId: string;
  readonly requestId: string;
}): void {
  askUserBus.emit({
    type: ASK_USER_EVENT_TYPE,
    sessionId: input.sessionId,
    requestId: input.requestId,
    kind,
    occurredAt: new Date().toISOString(),
  });
}

/** A turn parked on a question. Call only after the park has COMMITTED. */
export function emitAskUserRequested(input: {
  readonly sessionId: string;
  readonly requestId: string;
}): void {
  emitAskUser("requested", input);
}

/** A question left `pending`. Call only after the settlement has COMMITTED. */
export function emitAskUserSettled(input: {
  readonly sessionId: string;
  readonly requestId: string;
}): void {
  emitAskUser("settled", input);
}
