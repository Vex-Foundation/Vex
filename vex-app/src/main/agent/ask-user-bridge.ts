/**
 * Engine -> renderer ask-user bridge.
 *
 * Subscribes to the in-process `askUserBus`
 * (`src/vex-agent/engine/runtime/ask-user-bus.ts`) and broadcasts each event to
 * every BrowserWindow on `EV.askUser.changed`: a turn parked on a new question,
 * or a question that was settled.
 *
 * A pass-through validate, like the launch-form bridge: the engine payload is
 * bounded to ids, an enum and a timestamp, so there is nothing to sanitize,
 * only to verify. A payload carrying anything else (question text, labels,
 * answers) is dropped at this boundary and logged, never forwarded.
 *
 * The producers emit only AFTER the transaction that wrote the row has
 * committed, so a renderer that re-reads `askUser.list` on this signal finds it.
 *
 * Import discipline: the bus is imported DIRECTLY from `ask-user-bus.js`, a
 * leaf with no DB import, so mounting this bridge pulls nothing of the
 * engine's database graph into main.
 */

import { EV } from "@shared/ipc/channels.js";
import { askUserEventSchema } from "@shared/schemas/ask-user.js";
import { askUserBus } from "@vex-agent/engine/runtime/ask-user-bus.js";
import { broadcastToAllWindows } from "../lifecycle/broadcast.js";
import { log } from "../logger/index.js";

/** Subscribe the ask-user bus. Returns the teardown the caller pushes into its cleanup. */
export function setupAskUserBridge(): () => void {
  const off = askUserBus.subscribe((event) => {
    const parsed = askUserEventSchema.safeParse(event);
    if (!parsed.success) {
      log.warn("[agent:ask-user-bridge] dropped invalid payload", {
        issues: parsed.error.issues,
      });
      return;
    }
    broadcastToAllWindows(EV.askUser.changed, parsed.data);
  });

  return () => {
    off();
  };
}
