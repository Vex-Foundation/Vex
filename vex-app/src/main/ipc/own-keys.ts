/**
 * Settings > Models, the Own key side: list, add (after one real call), check
 * again, make default, remove, Fallback, "use my keys for chats", and a direct
 * provider's model list for Add key. The
 * store (`main/models/own-keys.ts`) does the work; this file only binds it to
 * the channels and their schemas.
 */

import { CH } from "@shared/ipc/channels.js";
import {
  ownKeyIdInputSchema,
  ownKeysAddInputSchema,
  ownKeysFallbackInputSchema,
  ownKeysListInputSchema,
  ownKeysListModelsInputSchema,
  ownKeysStateSchema,
  ownKeysUseInputSchema,
} from "@shared/schemas/own-model-keys.js";
import { providerListOpenAICompatibleModelsResultSchema } from "@shared/schemas/provider.js";
import { listNativeKeyModels, ownKeysStore, type OwnKeysStore } from "../models/own-keys.js";
import { registerHandler } from "./register-handler.js";

export function registerOwnKeysHandlers(store: () => OwnKeysStore = ownKeysStore): ReadonlyArray<() => void> {
  return [
    registerHandler({
      channel: CH.models.ownKeysList,
      domain: "models",
      inputSchema: ownKeysListInputSchema,
      outputSchema: ownKeysStateSchema,
      handle: () => store().list(),
    }),
    registerHandler({
      channel: CH.models.ownKeysAdd,
      domain: "models",
      inputSchema: ownKeysAddInputSchema,
      outputSchema: ownKeysStateSchema,
      handle: (input, ctx) => store().add(input, ctx.requestId, ctx.signal),
    }),
    registerHandler({
      channel: CH.models.ownKeysCheck,
      domain: "models",
      inputSchema: ownKeyIdInputSchema,
      outputSchema: ownKeysStateSchema,
      handle: (input, ctx) => store().check(input.id, ctx.requestId, ctx.signal),
    }),
    registerHandler({
      channel: CH.models.ownKeysMakeDefault,
      domain: "models",
      inputSchema: ownKeyIdInputSchema,
      outputSchema: ownKeysStateSchema,
      handle: (input, ctx) => store().makeDefault(input.id, ctx.requestId),
    }),
    registerHandler({
      channel: CH.models.ownKeysRemove,
      domain: "models",
      inputSchema: ownKeyIdInputSchema,
      outputSchema: ownKeysStateSchema,
      handle: (input, ctx) => store().remove(input.id, ctx.requestId),
    }),
    registerHandler({
      channel: CH.models.ownKeysSetFallback,
      domain: "models",
      inputSchema: ownKeysFallbackInputSchema,
      outputSchema: ownKeysStateSchema,
      handle: (input, ctx) => store().setFallback(input.on, ctx.requestId, ctx.signal),
    }),
    registerHandler({
      channel: CH.models.ownKeysUse,
      domain: "models",
      inputSchema: ownKeysUseInputSchema,
      outputSchema: ownKeysStateSchema,
      handle: (_input, ctx) => store().useOwnKeys(ctx.requestId),
    }),
    registerHandler({
      channel: CH.models.ownKeysListModels,
      domain: "models",
      inputSchema: ownKeysListModelsInputSchema,
      outputSchema: providerListOpenAICompatibleModelsResultSchema,
      handle: (input, ctx) => listNativeKeyModels(input, ctx.requestId, ctx.signal),
    }),
  ];
}
