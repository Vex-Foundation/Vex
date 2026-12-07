import { CH, EV } from "../../shared/ipc/channels.js";
import {
  askUserAnswerInputSchema,
  askUserEventSchema,
  askUserListInputSchema,
  askUserListPendingInputSchema,
  askUserSkipInputSchema,
} from "../../shared/schemas/ask-user.js";
import type {
  AskUserAnswerInput,
  AskUserListInput,
  AskUserSkipInput,
} from "../../shared/schemas/ask-user.js";
import type { AskUserBridge } from "../../shared/types/bridge/agent/ask-user.js";
import { invokeWithSchema, subscribe } from "../_dispatch.js";

/** vex.askUser.* - the question card's calls; inputs validated here and again in main. */
export const askUser = {
  list(input: AskUserListInput) {
    return invokeWithSchema(CH.askUser.list, input, askUserListInputSchema);
  },
  listPending() {
    return invokeWithSchema(CH.askUser.listPending, {}, askUserListPendingInputSchema);
  },
  answer(input: AskUserAnswerInput) {
    return invokeWithSchema(CH.askUser.answer, input, askUserAnswerInputSchema);
  },
  skip(input: AskUserSkipInput) {
    return invokeWithSchema(CH.askUser.skip, input, askUserSkipInputSchema);
  },
  onChanged(cb) {
    return subscribe(EV.askUser.changed, askUserEventSchema, cb);
  },
} satisfies AskUserBridge;
