/**
 * The member's own picture (Settings > Profile > Picture): the query the
 * account cell and Settings both read, and the set and clear mutations that
 * refresh it, so the two circles change together (Cloud's `avatarQuery`).
 *
 * The answer is a `data:` URL main built from stored bytes and the preload
 * checked again, or null for the drawn disc. It is kept on this computer and
 * is never in a prompt.
 */

import {
  useMutation,
  useQuery,
  useQueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from "@tanstack/react-query";
import type { Result } from "@shared/ipc/result.js";
import type { ProfilePictureView } from "@shared/schemas/profile-picture.js";

export const PROFILE_PICTURE_QUERY_KEY = ["profilePicture"] as const;

export function useProfilePicture(): UseQueryResult<Result<ProfilePictureView>> {
  return useQuery({
    queryKey: PROFILE_PICTURE_QUERY_KEY,
    queryFn: () => window.vex.settings.getProfilePicture(),
  });
}

/** The picture to draw from the query's answer: its URL, or null for the disc. */
export function profilePictureSrc(result: Result<ProfilePictureView> | undefined): string | null {
  if (result === undefined || !result.ok || result.data === null) return null;
  return result.data.dataUrl;
}

export function useSetProfilePicture(): UseMutationResult<Result<ProfilePictureView>, Error, Uint8Array> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (bytes: Uint8Array) => window.vex.settings.setProfilePicture({ bytes }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: PROFILE_PICTURE_QUERY_KEY }),
  });
}

export function useClearProfilePicture(): UseMutationResult<Result<ProfilePictureView>, Error, void> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => window.vex.settings.clearProfilePicture(),
    onSettled: () => queryClient.invalidateQueries({ queryKey: PROFILE_PICTURE_QUERY_KEY }),
  });
}
