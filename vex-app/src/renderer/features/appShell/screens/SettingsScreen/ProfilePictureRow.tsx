/**
 * Settings > Profile > Picture (VEX Cloud's PLAN D47, `ProfilePicture.tsx`):
 * the member's own picture, the first row of the Profile section.
 *
 * - The 64 circle (`PersonAvatar`): the picture, else the person glyph the
 *   account cell draws.
 * - "Upload picture": the framed key (Cloud's secondary `outline`; desktop's
 *   `ghost`), never blue: the page's blue stays where it is. It opens the
 *   file picker for PNG, JPEG or WebP. The renderer decodes the file, cuts
 *   the centre square, scales it to 256 x 256 and sends a JPEG at 0.85
 *   (`squareJpeg`); the preload and main judge it again by content and size.
 * - "Remove picture": the bare key (Cloud's quiet `ghost`), only while a
 *   picture is set.
 * - One line under the name says what is accepted. A file that cannot be
 *   decoded, a refusal or a failed request replaces it with the row's error
 *   line until the next try.
 *
 * Upload and remove refresh the picture query, so the account cell's disc and
 * this circle change together. The picture stays on this computer and is
 * never in a prompt.
 */

import { useId, useRef, useState, type ChangeEvent, type JSX } from "react";
import type { Result } from "@shared/ipc/result.js";
import type { ProfilePictureView } from "@shared/schemas/profile-picture.js";
import { Button } from "../../../../components/ui/button.js";
import {
  profilePictureSrc,
  useClearProfilePicture,
  useProfilePicture,
  useSetProfilePicture,
} from "../../../../lib/api/profile-picture.js";
import { squareJpeg } from "../../../../lib/profile-picture/square-picture.js";
import { PersonAvatar } from "../../PersonAvatar.js";
import { RowErrorLine } from "../../watchlist/RowErrorLine.js";

/** Cloud's words (PLAN D47). */
export const PROFILE_PICTURE_WORDS = {
  title: "Picture",
  upload: "Upload picture",
  uploading: "Uploading…",
  remove: "Remove picture",
  removing: "Removing…",
  rule: "A PNG, JPEG, or WebP picture, cropped to a square.",
  notAPicture: "That file is not a picture. Choose a PNG, JPEG, or WebP file.",
  refused: "That picture could not be used. Choose another one.",
  saveFailed: "The picture could not be saved. Try again.",
  removeFailed: "The picture could not be removed. Try again.",
} as const;

/** What a set answer means for the row: nothing to say, a refusal, or a failure. */
function uploadProblem(stored: Result<ProfilePictureView>): string | null {
  if (stored.ok) return null;
  return stored.error.code === "validation.invalid_input"
    ? PROFILE_PICTURE_WORDS.refused
    : PROFILE_PICTURE_WORDS.saveFailed;
}

export function ProfilePictureRow(): JSX.Element {
  const input = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const picture = useProfilePicture();
  const upload = useSetProfilePicture();
  const remove = useClearProfilePicture();
  const [problem, setProblem] = useState<string | null>(null);
  const [decoding, setDecoding] = useState(false);
  const src = profilePictureSrc(picture.data);
  const uploading = decoding || upload.isPending;

  const pick = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) return;
    setProblem(null);
    setDecoding(true);
    let square: Uint8Array;
    try {
      square = await squareJpeg(file);
    } catch {
      setProblem(PROFILE_PICTURE_WORDS.notAPicture);
      return;
    } finally {
      setDecoding(false);
    }
    upload.mutate(square, {
      onSuccess: (stored) => setProblem(uploadProblem(stored)),
      onError: () => setProblem(PROFILE_PICTURE_WORDS.saveFailed),
    });
  };

  const clear = (): void => {
    setProblem(null);
    remove.mutate(undefined, {
      onSuccess: (cleared) => {
        if (!cleared.ok) setProblem(PROFILE_PICTURE_WORDS.removeFailed);
      },
      onError: () => setProblem(PROFILE_PICTURE_WORDS.removeFailed),
    });
  };

  return (
    <div role="group" aria-labelledby={titleId} className="vex-pref" data-vex-settings-profile-picture>
      <div className="vex-pref__picture">
        <PersonAvatar size={64} src={src} />
        <div className="min-w-0">
          <p id={titleId} className="vex-pref__title">
            {PROFILE_PICTURE_WORDS.title}
          </p>
          {problem !== null ? (
            <RowErrorLine words={problem} />
          ) : (
            <p className="vex-pref__help">{PROFILE_PICTURE_WORDS.rule}</p>
          )}
        </div>
      </div>
      <div className="vex-pref__control">
        <input
          ref={input}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          hidden
          tabIndex={-1}
          onChange={(event) => void pick(event)}
        />
        <Button
          variant="ghost"
          size="sm"
          disabled={uploading || remove.isPending}
          onClick={() => input.current?.click()}
        >
          {uploading ? PROFILE_PICTURE_WORDS.uploading : PROFILE_PICTURE_WORDS.upload}
        </Button>
        {src !== null ? (
          <Button variant="bare" size="sm" disabled={uploading || remove.isPending} onClick={clear}>
            {remove.isPending ? PROFILE_PICTURE_WORDS.removing : PROFILE_PICTURE_WORDS.remove}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
