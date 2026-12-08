/**
 * User profile ("Vex setup") query + mutation — DB-backed personalization
 * (soul singleton), replacing the retired local `persona.md` file.
 */

import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
  type UseMutationResult,
  type UseQueryResult,
} from "@tanstack/react-query";
import type { Result } from "@shared/ipc/result.js";
import type { UserProfile, UserProfilePatch } from "@shared/schemas/user-profile.js";

export const USER_PROFILE_QUERY_KEY = ["userProfile"] as const;

/**
 * Re-read the profile. The agent's Profile tool writes it from chat, outside
 * this renderer's mutation, so Settings and the sidebar refresh when an
 * approval resolves and when a tool result lands in the transcript.
 */
export function invalidateUserProfile(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: USER_PROFILE_QUERY_KEY });
}

export function useUserProfile(): UseQueryResult<Result<UserProfile>> {
  return useQuery({
    queryKey: USER_PROFILE_QUERY_KEY,
    queryFn: () => window.vex.settings.getUserProfile(),
  });
}

/** Sends only the fields given: an absent field keeps its stored value. */
export function useSetUserProfile(): UseMutationResult<
  Result<UserProfile>,
  Error,
  UserProfilePatch
> {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: UserProfilePatch) => window.vex.settings.setUserProfile(patch),
    onSuccess: () => {
      void invalidateUserProfile(queryClient);
    },
  });
}
