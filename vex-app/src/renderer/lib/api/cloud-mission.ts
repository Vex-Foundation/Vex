/**
 * "Continue in VEX Cloud" for a mission. Every change runs from a press only
 * and is never retried here. Afterwards the mission's own reads are read
 * again: it may have been stopped, blocked here or freed.
 */

import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  CloudMissionContinueInput,
  CloudMissionInput,
  CloudMissionState,
  CloudMissionTakeBackInput,
} from "@shared/schemas/cloud-mission.js";
import { missionKeys, runtimeKeys } from "./queryKeys.js";

const viewKey = (sessionId: string) => ["cloudSend", "mission", sessionId] as const;
const handoverKey = (sessionId: string) => ["cloudSend", "missionHandover", sessionId] as const;

async function readAgain(client: QueryClient, sessionId: string): Promise<void> {
  await Promise.all(
    [viewKey(sessionId), handoverKey(sessionId), runtimeKeys.state(sessionId), missionKeys.draft(sessionId), missionKeys.renewableSource(sessionId), ["cloudLink"]].map(
      (queryKey) => client.invalidateQueries({ queryKey }),
    ),
  );
}

/** Read fresh each time the dialog opens. */
export function useCloudMission(sessionId: string) {
  return useQuery({
    queryKey: viewKey(sessionId),
    queryFn: async () => window.vex.cloudSend.mission({ sessionId }),
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}

/** Where a mission that was sent stands, or null: not sent, or not known here. */
export function useMissionHandover(sessionId: string, missionId: string | null): CloudMissionState | null {
  const { data } = useQuery({
    queryKey: [...handoverKey(sessionId), missionId],
    queryFn: async () => (missionId === null ? null : window.vex.cloudSend.missionHandover({ sessionId, missionId })),
    enabled: missionId !== null,
    staleTime: 0,
  });
  return data?.ok ? data.data.state : null;
}

function useChange<I extends { readonly sessionId: string }, R>(change: (input: I) => Promise<R>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: change,
    retry: false,
    onSettled: async (_result, _error, { sessionId }) => readAgain(client, sessionId),
  });
}

export const useContinueMission = () =>
  useChange(async (input: CloudMissionContinueInput) => window.vex.cloudSend.continueMission(input));
export const useSendMissionAgain = () => useChange(async (input: CloudMissionInput) => window.vex.cloudSend.sendMissionAgain(input));
export const useTakeBackMission = () =>
  useChange(async (input: CloudMissionTakeBackInput) => window.vex.cloudSend.takeBackMission(input));
export function useOpenCloudMission() {
  return useMutation({ mutationFn: async (input: CloudMissionInput) => window.vex.cloudSend.openMission(input), retry: false });
}
