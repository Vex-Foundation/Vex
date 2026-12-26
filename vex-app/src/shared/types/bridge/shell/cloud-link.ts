import type { Result } from "../../../ipc/result.js";
import type { CloudLinkAnswerInput, CloudLinkView } from "../../../schemas/cloud-link.js";

/** This computer's link to a VEX Cloud account. Every call answers where it stands. */
export interface CloudLinkBridge {
  /** What this app knows, without asking Cloud. */
  readonly view: () => Promise<Result<CloudLinkView>>;
  /** Asks Cloud, and finishes a confirm or a disconnect that had no answer. */
  readonly refresh: () => Promise<Result<CloudLinkView>>;
  /** Opens VEX Cloud in the browser on this computer. */
  readonly start: () => Promise<Result<CloudLinkView>>;
  /** "Is this your account?" */
  readonly answer: (input: CloudLinkAnswerInput) => Promise<Result<CloudLinkView>>;
  readonly cancel: () => Promise<Result<CloudLinkView>>;
  readonly disconnect: () => Promise<Result<CloudLinkView>>;
}
