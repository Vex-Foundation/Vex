/**
 * Settings > VEX Cloud > Send to VEX Cloud.
 *
 * `useCloudSendOptions` lists what may go. Sending, summarizing and opening
 * the review page run from a press only and are never retried here: a second
 * try is the user's choice. `useCloudChat` and the two after it serve the
 * chat title bar's "Continue in VEX Cloud", which sends one chat alone.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CloudSendContinueInput, CloudSendInput, CloudSendProblem, CloudSendSummaryResult } from "@shared/schemas/cloud-send.js";
import type { AbortableInvocation } from "@shared/types/bridge/common.js";

const KEY = ["cloudSend", "options"] as const;
const LINK_KEY = ["cloudLink"] as const;

/** Answers that mean the link itself changed, so its view must be read again. */
const LINK_PROBLEMS: ReadonlySet<CloudSendProblem> = new Set(["locked", "not_connected", "link_ended", "stopped"]);

/** Read fresh each time the screen opens: the items live in main and change outside it. */
export function useCloudSendOptions(enabled: boolean) {
  return useQuery({
    queryKey: KEY,
    queryFn: async () => window.vex.cloudSend.options(),
    enabled,
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}

export function useSendToCloud() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (input: CloudSendInput) => window.vex.cloudSend.sendItems(input),
    retry: false,
    onSuccess: async (result) => {
      if (!result.ok || result.data.status !== "refused") return;
      const { problem } = result.data;
      if (LINK_PROBLEMS.has(problem)) await client.invalidateQueries({ queryKey: LINK_KEY });
      if (problem === "items_refused") await client.invalidateQueries({ queryKey: KEY });
    },
  });
}

/** Call from a press; `cancel()` stops the model. A cancelled call answers `internal.cancelled`. */
export function summarizeChatForCloud(sessionId: string, useModel: boolean, renew = false): AbortableInvocation<CloudSendSummaryResult> {
  return window.vex.cloudSend.summarizeChat(renew ? { sessionId, useModel, renew } : { sessionId, useModel });
}

export function useOpenCloudReview() {
  return useMutation({ mutationFn: async () => window.vex.cloudSend.openReview(), retry: false });
}

const chatKey = (sessionId: string) => ["cloudSend", "chat", sessionId] as const;

/** One chat as it may go, read fresh each time its dialog opens. */
export function useCloudChat(sessionId: string) {
  return useQuery({
    queryKey: chatKey(sessionId),
    queryFn: async () => window.vex.cloudSend.chat({ sessionId }),
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}

export function useContinueInCloud() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (input: CloudSendContinueInput) => window.vex.cloudSend.continueChat(input),
    retry: false,
    onSuccess: async (result, { sessionId }) => {
      if (!result.ok || result.data.status !== "refused") return;
      const { problem } = result.data;
      if (LINK_PROBLEMS.has(problem)) await client.invalidateQueries({ queryKey: LINK_KEY });
      // It changed since it was shown: the next press goes with the chat as it is now.
      if (problem === "items_refused") await client.invalidateQueries({ queryKey: chatKey(sessionId) });
    },
  });
}

export function useOpenContinuedChat() {
  return useMutation({ mutationFn: async (sessionId: string) => window.vex.cloudSend.openContinued({ sessionId }), retry: false });
}
