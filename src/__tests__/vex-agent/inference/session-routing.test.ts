/**
 * Session routing as an optional provider hook.
 *
 * Pinned:
 *  - a provider WITHOUT the hook passes the config through unchanged (the same
 *    object), reports no switched endpoint and has nothing to clear;
 *  - a call with no session is never routed, hook or not;
 *  - a provider WITH the hook is asked, and an explicit routing argument (the
 *    compaction test seam) wins over the provider's own hook;
 *  - a malformed hook is treated as no hook;
 *  - OpenRouter's hook, built from its failover deps, resolves the switched
 *    endpoint's price and window, reads the switch synchronously and clears it;
 *    with routing disabled (Vex Cloud) it passes the config through.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearSessionRouting,
  resolveSessionConfig,
  sessionRoutingOf,
  switchedEndpointTag,
} from "@vex-agent/inference/session-routing.js";
import {
  resetAllSessionEndpointState,
  sessionRoutingFromFailoverDeps,
  type EndpointFailoverDeps,
} from "@vex-agent/inference/openrouter/endpoint-failover.js";
import {
  commitEndpointSwitch,
  getSwitchedEndpointTag,
} from "@vex-agent/inference/openrouter/endpoint-failover/session-endpoint-state.js";
import type {
  EndpointCandidate,
  InferenceConfig,
  SessionRoutingHook,
} from "@vex-agent/inference/types.js";
import { fakeInferenceProvider } from "../../helpers/inference-provider.js";

const MODEL = "vendor/model";
const SESSION = "session-1";

function config(overrides: Partial<InferenceConfig> = {}): InferenceConfig {
  return {
    provider: "openrouter",
    model: MODEL,
    contextLimit: 200_000,
    maxOutputTokens: 8_192,
    inputPricePerM: 1,
    outputPricePerM: 5,
    priceCurrency: "USD",
    cachePricePerM: null,
    cacheWritePricePerM: null,
    reasoningPricePerM: null,
    supportsReasoningEffort: false,
    endpointTag: "pinned/fp8",
    ...overrides,
  };
}

const SWITCHED: EndpointCandidate = {
  tag: "sibling/fp8",
  providerName: "Sibling",
  uptimePercent: 99.9,
  contextLength: 128_000,
  inputPricePerM: 2,
  outputPricePerM: 8,
  cachePricePerM: null,
  cacheWritePricePerM: null,
  reasoningPricePerM: null,
};

function fakeHook(resolved: InferenceConfig): SessionRoutingHook & {
  readonly resolve: ReturnType<typeof vi.fn<SessionRoutingHook["resolve"]>>;
  readonly clear: ReturnType<typeof vi.fn<SessionRoutingHook["clear"]>>;
} {
  return {
    resolve: vi.fn<SessionRoutingHook["resolve"]>(async () => resolved),
    switchedEndpointTag: () => "hook/tag",
    clear: vi.fn<SessionRoutingHook["clear"]>(),
  };
}

beforeEach(() => {
  resetAllSessionEndpointState();
});

describe("a provider without session routing", () => {
  it("passes the config through unchanged: the same object", async () => {
    const provider = fakeInferenceProvider();
    const input = config();

    await expect(resolveSessionConfig(provider, input, SESSION)).resolves.toBe(input);
  });

  it("reports no switched endpoint, even when another provider's state has one", () => {
    commitEndpointSwitch({ sessionId: SESSION, model: MODEL }, "sibling/fp8");
    const provider = fakeInferenceProvider();

    expect(switchedEndpointTag(provider, SESSION, MODEL)).toBeNull();
  });

  it("has nothing to clear, and leaves other state alone", () => {
    commitEndpointSwitch({ sessionId: SESSION, model: MODEL }, "sibling/fp8");

    clearSessionRouting(fakeInferenceProvider(), SESSION, MODEL);

    expect(getSwitchedEndpointTag({ sessionId: SESSION, model: MODEL })).toBe("sibling/fp8");
  });

  it("treats a structural (judge-shaped) provider with no hook the same way", async () => {
    const judgeShaped = { loadConfig: async () => null, chatCompletionSimple: async () => ({ content: "" }) };
    const input = config();

    expect(sessionRoutingOf(judgeShaped)).toBeNull();
    await expect(resolveSessionConfig(judgeShaped, input, SESSION)).resolves.toBe(input);
  });

  it("treats a malformed hook as no hook", async () => {
    const provider = { sessionRouting: { resolve: async () => config({ model: "wrong" }) } };
    const input = config();

    expect(sessionRoutingOf(provider)).toBeNull();
    await expect(resolveSessionConfig(provider, input, SESSION)).resolves.toBe(input);
  });
});

describe("a provider with session routing", () => {
  it("asks the hook for the session's config", async () => {
    const resolved = config({ endpointTag: "hook/tag" });
    const hook = fakeHook(resolved);
    const provider = fakeInferenceProvider({ sessionRouting: hook });
    const input = config();

    await expect(resolveSessionConfig(provider, input, SESSION)).resolves.toBe(resolved);
    expect(hook.resolve).toHaveBeenCalledWith(input, SESSION);
    expect(switchedEndpointTag(provider, SESSION, MODEL)).toBe("hook/tag");

    clearSessionRouting(provider, SESSION, MODEL);
    expect(hook.clear).toHaveBeenCalledWith(SESSION, MODEL);
  });

  it("never routes a call with no session", async () => {
    const hook = fakeHook(config({ endpointTag: "hook/tag" }));
    const provider = fakeInferenceProvider({ sessionRouting: hook });
    const input = config();

    await expect(resolveSessionConfig(provider, input, null)).resolves.toBe(input);
    expect(hook.resolve).not.toHaveBeenCalled();
  });

  it("lets an explicit routing argument win over the provider's own hook", async () => {
    const own = fakeHook(config({ endpointTag: "own/tag" }));
    const injected = fakeHook(config({ endpointTag: "injected/tag" }));
    const provider = fakeInferenceProvider({ sessionRouting: own });

    const resolved = await resolveSessionConfig(provider, config(), SESSION, injected);

    expect(resolved.endpointTag).toBe("injected/tag");
    expect(own.resolve).not.toHaveBeenCalled();
  });
});

describe("OpenRouter's hook over the endpoint failover", () => {
  function deps(routing?: "enabled" | "disabled"): EndpointFailoverDeps {
    return {
      loadCandidates: async () => [SWITCHED],
      loadPersistedSwitch: async () => null,
      persistSwitch: async () => {},
      ...(routing !== undefined && { endpointRouting: routing }),
    };
  }

  it("resolves the switched endpoint's price and window", async () => {
    commitEndpointSwitch({ sessionId: SESSION, model: MODEL }, SWITCHED.tag);
    const hook = sessionRoutingFromFailoverDeps(() => deps());

    const resolved = await hook.resolve(config(), SESSION);

    expect(resolved.endpointTag).toBe(SWITCHED.tag);
    expect(resolved.contextLimit).toBe(128_000);
    expect(resolved.inputPricePerM).toBe(2);
    expect(resolved.outputPricePerM).toBe(8);
  });

  it("returns the config it was handed until the session has switched", async () => {
    const hook = sessionRoutingFromFailoverDeps(() => deps());
    const input = config();

    await expect(hook.resolve(input, SESSION)).resolves.toBe(input);
  });

  it("reads and clears the switch synchronously, per model", () => {
    commitEndpointSwitch({ sessionId: SESSION, model: MODEL }, SWITCHED.tag);
    const hook = sessionRoutingFromFailoverDeps(() => deps());

    expect(hook.switchedEndpointTag(SESSION, MODEL)).toBe(SWITCHED.tag);
    expect(hook.switchedEndpointTag(SESSION, "vendor/other")).toBeNull();

    hook.clear(SESSION, MODEL);
    expect(hook.switchedEndpointTag(SESSION, MODEL)).toBeNull();
  });

  it("passes the config through when routing is disabled (Vex Cloud)", async () => {
    commitEndpointSwitch({ sessionId: SESSION, model: MODEL }, SWITCHED.tag);
    const hook = sessionRoutingFromFailoverDeps(() => deps("disabled"));
    const input = config();

    await expect(hook.resolve(input, SESSION)).resolves.toBe(input);
  });

  it("reads the deps per call, so a mode change is seen at once", async () => {
    commitEndpointSwitch({ sessionId: SESSION, model: MODEL }, SWITCHED.tag);
    let routing: "enabled" | "disabled" = "disabled";
    const hook = sessionRoutingFromFailoverDeps(() => deps(routing));
    const input = config();

    await expect(hook.resolve(input, SESSION)).resolves.toBe(input);
    routing = "enabled";
    await expect(hook.resolve(input, SESSION)).resolves.toMatchObject({ endpointTag: SWITCHED.tag });
  });
});
