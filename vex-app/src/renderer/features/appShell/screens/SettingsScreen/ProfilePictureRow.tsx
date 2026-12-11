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
 *
 * The circle, the words, the keys and the file picker are
 * `ProfilePictureField`'s, shared with the "Personalize Vex" dialog; what is
 * this row's own is that it writes at once, on upload and on remove.
 */

import { useId, useState, type JSX } from "react";
import type { Result } from "@shared/ipc/result.js";
import type { ProfilePictureView } from "@shared/schemas/profile-picture.js";
import {
  profilePictureSrc,
  useClearProfilePicture,
  useProfilePicture,
  useSetProfilePicture,
} from "../../../../lib/api/profile-picture.js";
import { PROFILE_PICTURE_WORDS, ProfilePictureField, usePicturePick } from "../../ProfilePictureField.js";

/** What a set answer means for the row: nothing to say, a refusal, or a failure. */
function uploadProblem(stored: Result<ProfilePictureView>): string | null {
  if (stored.ok) return null;
  return stored.error.code === "validation.invalid_input"
    ? PROFILE_PICTURE_WORDS.refused
    : PROFILE_PICTURE_WORDS.saveFailed;
}

export function ProfilePictureRow(): JSX.Element {
  const titleId = useId();
  const picture = useProfilePicture();
  const upload = useSetProfilePicture();
  const remove = useClearProfilePicture();
  const [problem, setProblem] = useState<string | null>(null);
  const src = profilePictureSrc(picture.data);

  const pick = usePicturePick({
    onStart: () => setProblem(null),
    onPicked: (square) => {
      if (square === null) {
        setProblem(PROFILE_PICTURE_WORDS.notAPicture);
        return;
      }
      upload.mutate(square, {
        onSuccess: (stored) => setProblem(uploadProblem(stored)),
        onError: () => setProblem(PROFILE_PICTURE_WORDS.saveFailed),
      });
    },
  });
  const uploading = pick.decoding || upload.isPending;
  const held = uploading || remove.isPending;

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
    <ProfilePictureField
      variant="pref"
      titleId={titleId}
      src={src}
      problem={problem}
      input={pick.input}
      upload={{
        word: uploading ? PROFILE_PICTURE_WORDS.uploading : PROFILE_PICTURE_WORDS.upload,
        disabled: held,
        onClick: pick.choose,
      }}
      remove={
        src !== null
          ? {
              word: remove.isPending ? PROFILE_PICTURE_WORDS.removing : PROFILE_PICTURE_WORDS.remove,
              disabled: held,
              onClick: clear,
            }
          : null
      }
    />
  );
}
