import type { Result } from "../../../ipc/result.js";
import type { PictureSaveInput, PictureSaveResult } from "../../../schemas/pictures.js";

/**
 * Save a picture the renderer drew (the PnL card's PNG) to a file the user
 * chooses. ONE METHOD, and its input names no place: bounded PNG bytes and a
 * suggested file name. Main decodes the bytes, opens the native save dialog
 * parented to the window, and writes only the path the user picked there; the
 * path never comes back. A dismissed dialog is `cancelled`, not a failure.
 */
export interface PicturesBridge {
  readonly save: (input: PictureSaveInput) => Promise<Result<PictureSaveResult>>;
}
