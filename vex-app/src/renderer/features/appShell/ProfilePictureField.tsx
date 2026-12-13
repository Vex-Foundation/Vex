/**
 * THE PICTURE ROW'S PIECES (docs/design/H3-DESKTOP.md section 4.18): what
 * Settings > Profile's Picture row and the "Personalize Vex" dialog's picture
 * row share. Each owns when the picture is written: Settings on upload, the
 * dialog only on its Save.
 *
 * - `usePicturePick`: the hidden file input for PNG, JPEG or WebP, the opener
 *   its key calls, and the decode. The renderer cuts the file's centre square,
 *   scales it to 256 x 256 and encodes a JPEG at 0.85 (`squareJpeg`); a file
 *   the browser cannot read gives null. The bytes are handed on and never
 *   logged; the preload and main judge them again by content.
 * - `ProfilePictureField`: the 64 circle (`PersonAvatar`, decorative: the
 *   group is labelled by its title), the title over one line saying what is
 *   accepted, or the row's error line in its place (an alert, so it is read
 *   out), and the keys: the framed key that opens the picker, and the bare
 *   Remove key while there is a picture to remove. Both are real buttons;
 *   the file input itself takes no Tab stop.
 *
 * Two layouts, one set of parts: `pref` is the Settings row (the circle and
 * its words at the left, the keys at the right); `dialog` stacks the keys
 * under the words, beside the circle, for the dialog's narrower column.
 */

import { useRef, useState, type ChangeEvent, type JSX } from "react";
import { Button } from "../../components/ui/button.js";
import { squareJpeg } from "../../lib/profile-picture/square-picture.js";
import { PersonAvatar } from "./PersonAvatar.js";
import { DIALOG_HINT_CLASS, DIALOG_LABEL_CLASS } from "./SessionCreator/dialog-fields.js";
import { RowErrorLine } from "./watchlist/RowErrorLine.js";

/** Cloud's words (PLAN D47), and the dialog's one more key word. */
export const PROFILE_PICTURE_WORDS = {
  title: "Picture",
  upload: "Upload picture",
  change: "Change picture",
  uploading: "Uploading…",
  remove: "Remove picture",
  removing: "Removing…",
  rule: "A PNG, JPEG, or WebP picture, cropped to a square.",
  notAPicture: "That file is not a picture. Choose a PNG, JPEG, or WebP file.",
  refused: "That picture could not be used. Choose another one.",
  saveFailed: "The picture could not be saved. Try again.",
  removeFailed: "The picture could not be removed. Try again.",
} as const;

export const PROFILE_PICTURE_ACCEPT = "image/png,image/jpeg,image/webp";

export interface PicturePick {
  /** The hidden file input; render it once, inside the row. */
  readonly input: JSX.Element;
  /** Opens the file picker (the key's press). */
  readonly choose: () => void;
  /** True while a chosen file is being decoded and cut. */
  readonly decoding: boolean;
}

/**
 * The file picker and the cut. `onStart` runs as soon as a file is chosen,
 * `onPicked` once it is cut: the encoded square, or null for a file that is
 * no picture the browser can read.
 */
export function usePicturePick({
  onStart,
  onPicked,
}: {
  readonly onStart?: () => void;
  readonly onPicked: (square: Uint8Array | null) => void;
}): PicturePick {
  const ref = useRef<HTMLInputElement>(null);
  const [decoding, setDecoding] = useState(false);

  const pick = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) return;
    onStart?.();
    setDecoding(true);
    let square: Uint8Array | null;
    try {
      square = await squareJpeg(file);
    } catch {
      square = null;
    } finally {
      setDecoding(false);
    }
    onPicked(square);
  };

  const input = (
    <input
      ref={ref}
      type="file"
      accept={PROFILE_PICTURE_ACCEPT}
      hidden
      tabIndex={-1}
      onChange={(event) => void pick(event)}
    />
  );
  return { input, choose: () => ref.current?.click(), decoding };
}

/** One of the row's keys: its word, whether it is held, what it does. */
export interface PictureKey {
  readonly word: string;
  readonly disabled: boolean;
  readonly onClick: () => void;
}

export function ProfilePictureField({
  variant,
  titleId,
  src,
  problem,
  input,
  upload,
  remove,
}: {
  readonly variant: "pref" | "dialog";
  /** The title's id; the group is labelled by it. */
  readonly titleId: string;
  /** What the circle draws: a `data:` URL, or null for the person glyph. */
  readonly src: string | null;
  /** The row's error sentence, in place of the rule line; null for none. */
  readonly problem: string | null;
  readonly input: JSX.Element;
  readonly upload: PictureKey;
  /** The Remove key, or null while there is no picture to remove. */
  readonly remove: PictureKey | null;
}): JSX.Element {
  const dialog = variant === "dialog";
  const line =
    problem !== null ? (
      <RowErrorLine words={problem} />
    ) : (
      <p className={dialog ? DIALOG_HINT_CLASS : "vex-pref__help"}>{PROFILE_PICTURE_WORDS.rule}</p>
    );
  const keys = (
    <>
      {input}
      <Button variant="ghost" size="sm" disabled={upload.disabled} onClick={upload.onClick}>
        {upload.word}
      </Button>
      {remove !== null ? (
        <Button variant="bare" size="sm" disabled={remove.disabled} onClick={remove.onClick}>
          {remove.word}
        </Button>
      ) : null}
    </>
  );

  if (dialog) {
    return (
      <div role="group" aria-labelledby={titleId} className="vex-setup-pic" data-vex-setup-picture="">
        <PersonAvatar size={64} src={src} />
        <div className="vex-setup-pic__text">
          <p id={titleId} className={DIALOG_LABEL_CLASS}>
            {PROFILE_PICTURE_WORDS.title}
          </p>
          {line}
          <div className="vex-setup-pic__keys">{keys}</div>
        </div>
      </div>
    );
  }

  return (
    <div role="group" aria-labelledby={titleId} className="vex-pref" data-vex-settings-profile-picture>
      <div className="vex-pref__picture">
        <PersonAvatar size={64} src={src} />
        <div className="min-w-0">
          <p id={titleId} className="vex-pref__title">
            {PROFILE_PICTURE_WORDS.title}
          </p>
          {line}
        </div>
      </div>
      <div className="vex-pref__control">{keys}</div>
    </div>
  );
}
