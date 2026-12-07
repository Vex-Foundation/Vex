/**
 * The AskUser tool: stop mid-turn and ask the user 1 to 4 short questions with
 * clickable options, then continue the same turn with their answers.
 *
 * Offered in agent chat and mission setup, where the question card answers
 * it; never exported to Studio's MCP surface (`mcp/export-scope.ts`).
 *
 * `mutating: false`: a question moves nothing and must never raise an approval
 * card. An answer is never an approval either: the result says so, and any
 * action the answer leads to still raises its own card. Hidden while a mission
 * is running (nobody is at the screen), and refused there by the handler too,
 * because the dispatcher does not enforce visibility. Kept short on purpose: an
 * internal tool is always loaded and paid on every turn.
 */

import type { ToolDef } from "../types.js";
import { READ_ONLY_NO_VEX_FEE } from "../vex-fee-notes.js";

export const ASK_USER_TOOLS: readonly ToolDef[] = [
  {
    name: "AskUser", kind: "internal", mutating: false, pressureSafety: "safe_at_barrier", actionKind: "local_write",
    visibility: { hiddenInMissionRun: true },
    description: "Use this when you need the user's choice to go on: ask 1-4 short questions with options. The turn waits and returns their answers. Never use it to ask permission for an action.",
    returns: "RETURNS, when the user acts: their answers per question (chosen labels, typed text), or that they skipped, did not answer in time, or typed a message instead. Never an approval. Refused with a reason when a question is already waiting or no one can answer here.",
    vexFee: READ_ONLY_NO_VEX_FEE,
    parameters: { type: "object", properties: {
      questions: { type: "array", items: { type: "object", properties: {
        header: { type: "string", description: "Short tag, max 24 chars." },
        question: { type: "string" },
        multiSelect: { type: "boolean" },
        options: { type: "array", description: "None, or 2-4.", items: { type: "object", properties: {
          label: { type: "string" },
          description: { type: "string" },
        }, required: ["label"] } },
      }, required: ["header", "question"] } },
    }, required: ["questions"] },
  },
];
