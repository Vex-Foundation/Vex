import { CH } from "../../shared/ipc/channels.js";
import { pictureSaveInputSchema, type PictureSaveInput } from "../../shared/schemas/pictures.js";
import type { PicturesBridge } from "../../shared/types/bridge/shell/pictures.js";
import { invokeWithSchema } from "../_dispatch.js";

/**
 * Save a picture. One named method, no channel string, no `ipcRenderer`, and
 * no way to name a path: the bytes and the suggested name are validated here
 * with the same strict schema main parses them with (a bounded PNG, a plain
 * `vex-*.png` name) before anything crosses.
 */
export const pictures = {
  save(input: PictureSaveInput) {
    return invokeWithSchema(CH.pictures.save, input, pictureSaveInputSchema);
  },
} satisfies PicturesBridge;
