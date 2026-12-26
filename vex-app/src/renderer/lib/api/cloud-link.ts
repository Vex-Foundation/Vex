/**
 * Settings > VEX Cloud: where this computer's link stands.
 *
 * Every call answers with the fresh view, which replaces the cached one.
 * Nothing here starts a link on its own: `start` runs from a click only.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Result } from "@shared/ipc/result.js";
import type { CloudLinkView } from "@shared/schemas/cloud-link.js";

const KEY = ["cloudLink"] as const;

export function useCloudLink(): CloudLinkView | null {
  const query = useQuery({
    queryKey: KEY,
    queryFn: async () => window.vex.cloudLink.view(),
    // The answer arrives in main, from the browser, while Vex is in the background.
    refetchInterval: ({ state }) => (state.data?.ok && state.data.data.status === "waiting" ? 1_000 : false),
    refetchIntervalInBackground: true,
  });
  return query.data?.ok ? query.data.data : null;
}

export type CloudLinkStep = "refresh" | "start" | "yes" | "no" | "cancel" | "disconnect";

function run(step: CloudLinkStep): Promise<Result<CloudLinkView>> {
  const link = window.vex.cloudLink;
  if (step === "yes" || step === "no") return link.answer({ mine: step === "yes" });
  return link[step]();
}

export function useCloudLinkStep() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (step: CloudLinkStep) => run(step),
    onSuccess: async (result) => {
      await client.cancelQueries({ queryKey: KEY });
      if (result.ok) client.setQueryData(KEY, result);
    },
  });
}
