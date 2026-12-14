/**
 * `vex.runtime.listWorking`, read-only. The sessions with a turn running
 * app-wide, as ids (`database/working-sessions-db.ts`): the seed and the
 * net for the chats list's Working mark, whose live edges ride
 * `EV.engine.controlState` (docs/design/H3-DESKTOP.md section 1.4).
 *
 * Not execution-gated: it reads, and starts nothing.
 */

import { CH } from "@shared/ipc/channels.js";
import type { Result } from "@shared/ipc/result.js";
import {
  runtimeListWorkingInputSchema,
  runtimeWorkingSessionsDtoSchema,
  type RuntimeWorkingSessionsDto,
} from "@shared/schemas/runtime.js";
import { listWorkingSessionIds } from "../../database/working-sessions-db.js";
import { log } from "../../logger/index.js";
import { registerHandler } from "../register-handler.js";

export function registerRuntimeListWorkingHandler(): () => void {
  return registerHandler({
    channel: CH.runtime.listWorking,
    domain: "runtime",
    inputSchema: runtimeListWorkingInputSchema,
    outputSchema: runtimeWorkingSessionsDtoSchema,
    handle: async (_input, ctx): Promise<Result<RuntimeWorkingSessionsDto>> => {
      const outcome = await listWorkingSessionIds(ctx.requestId);
      if (!outcome.ok) {
        log.info(
          `[ipc:vex:runtime:listWorking] errCode=${outcome.error.code} correlationId=${ctx.requestId}`,
        );
        return outcome;
      }
      return { ok: true, data: { sessionIds: [...outcome.data] } };
    },
  });
}
