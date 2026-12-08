import { net } from "electron";
import {
  BlockscoutErrorCodes,
  blockscoutError,
} from "@tools/blockscout/errors.js";
import type { BlockscoutTransport } from "@tools/blockscout/transport.js";
import {
  fetchBlockscoutAddressTokenBalances,
  fetchBlockscoutAddressTransactions,
  type BlockscoutNetFetch,
} from "./http.js";

export interface BlockscoutBridgeHandle {
  readonly transport: BlockscoutTransport;
  /** Close admission, cancel active requests, and join the complete drain. */
  dispose(): Promise<void>;
}

function electronNetFetch(input: string, init: RequestInit): Promise<Response> {
  return net.fetch(input, init);
}

/** Build the main-owned Blockscout transport without opening any request. */
export function createBlockscoutBridgeTransport(
  fetcher: BlockscoutNetFetch = electronNetFetch,
): BlockscoutBridgeHandle {
  const lifecycleController = new AbortController();
  const active = new Set<Promise<unknown>>();
  let accepting = true;
  let pendingDisposal: Promise<void> | null = null;

  /** Admit one request, track it for the drain, and forget it when it settles. */
  async function admit<T>(start: () => Promise<T>): Promise<T> {
    if (!accepting) {
      throw blockscoutError(
        BlockscoutErrorCodes.TRANSPORT_UNAVAILABLE,
        "The Blockscout transport is not accepting new reads",
        "Wait for the desktop runtime to finish restarting before reading again.",
      );
    }
    const request = start();
    active.add(request);
    try {
      return await request;
    } finally {
      active.delete(request);
    }
  }

  const transport: BlockscoutTransport = {
    name: "electron_net",
    fetchAddressTokenBalances(chainId, address, options) {
      return admit(() =>
        fetchBlockscoutAddressTokenBalances(fetcher, chainId, address, options, lifecycleController.signal),
      );
    },
    fetchAddressTransactions(chainId, address, options) {
      return admit(() =>
        fetchBlockscoutAddressTransactions(fetcher, chainId, address, options, lifecycleController.signal),
      );
    },
  };

  return {
    transport,
    dispose() {
      pendingDisposal ??= (async () => {
        accepting = false;
        lifecycleController.abort();
        await Promise.allSettled([...active]);
      })();
      return pendingDisposal;
    },
  };
}
