/**
 * Save a picture the renderer drew through the native save dialog. Main owns
 * the dialog and the path; this module only ever sees `saved` or
 * `cancelled`, and a failure as a `Result` error.
 */

import type { Result } from "@shared/ipc/result.js";
import type { PictureSaveInput, PictureSaveResult } from "@shared/schemas/pictures.js";

export function savePicture(input: PictureSaveInput): Promise<Result<PictureSaveResult>> {
  return window.vex.pictures.save(input);
}
