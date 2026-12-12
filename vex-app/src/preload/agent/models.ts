import { CH } from "../../shared/ipc/channels.js";
import { modelsListAvailableInputSchema, modelsSetupListInputSchema } from "../../shared/schemas/models.js";
import type { ModelsListAvailableInput } from "../../shared/schemas/models.js";
import {
  ownKeyIdInputSchema,
  ownKeysAddInputSchema,
  ownKeysFallbackInputSchema,
  ownKeysListInputSchema,
  ownKeysListModelsInputSchema,
  ownKeysUseInputSchema,
  type OwnKeyIdInput,
  type OwnKeysAddInput,
  type OwnKeysFallbackInput,
  type OwnKeysListModelsInput,
} from "../../shared/schemas/own-model-keys.js";
import type { ModelsBridge } from "../../shared/types/bridge/agent/models.js";
import { invokeWithSchema } from "../_dispatch.js";

export const models = {
  listAvailable(input: ModelsListAvailableInput = {}) {
    return invokeWithSchema(
      CH.models.listAvailable,
      input,
      modelsListAvailableInputSchema
    );
  },
  listSetup() {
    return invokeWithSchema(CH.models.listSetup, {}, modelsSetupListInputSchema);
  },
  ownKeysList() {
    return invokeWithSchema(CH.models.ownKeysList, {}, ownKeysListInputSchema);
  },
  ownKeysAdd(input: OwnKeysAddInput) {
    return invokeWithSchema(CH.models.ownKeysAdd, input, ownKeysAddInputSchema);
  },
  ownKeysCheck(input: OwnKeyIdInput) {
    return invokeWithSchema(CH.models.ownKeysCheck, input, ownKeyIdInputSchema);
  },
  ownKeysMakeDefault(input: OwnKeyIdInput) {
    return invokeWithSchema(CH.models.ownKeysMakeDefault, input, ownKeyIdInputSchema);
  },
  ownKeysRemove(input: OwnKeyIdInput) {
    return invokeWithSchema(CH.models.ownKeysRemove, input, ownKeyIdInputSchema);
  },
  ownKeysSetFallback(input: OwnKeysFallbackInput) {
    return invokeWithSchema(CH.models.ownKeysSetFallback, input, ownKeysFallbackInputSchema);
  },
  ownKeysUse() {
    return invokeWithSchema(CH.models.ownKeysUse, {}, ownKeysUseInputSchema);
  },
  // A key typed in Add key (not yet saved) rides this one call to main.
  ownKeysListModels(input: OwnKeysListModelsInput) {
    return invokeWithSchema(CH.models.ownKeysListModels, input, ownKeysListModelsInputSchema);
  },
} satisfies ModelsBridge;
