/**
 * Her device gate (`kimm-gates.ts`), ported from VEX Cloud's `apps/web/src/components/kimm/kimm-gates.test.ts` (owner
 * decision 2026-11-15) for desktop's one rule.
 *
 * Regressions this catches:
 *   - H3's `<= 4` back in the gate: a 4 GB, 4 core device must pass (4 passes, under 4 is still);
 *   - a fact the renderer does not report counted as a failure (no `deviceMemory`, no `connection`);
 *   - reduced motion or Save-Data loading her 160 MB of textures for a figure that should not move;
 *   - a GPU without WebGL2 or 4096 textures let through;
 *   - the GPU probe keeping its WebGL context alive;
 *   - a jsdom-like window without `matchMedia` throwing instead of reading as "no reduced motion".
 *
 * And her circle's mirror gate (`kimmMirrorView`, Phase B, B4; Cloud's D39): the mirror draws only while she can be
 * seen (in view, the window shown, her panel's seat holding a live model, an unlocked shell), and reduced motion,
 * Save-Data and a refused device keep her chip. Her idle life at 30 fps while a circle mirrors her is
 * `createKimmLive`'s (below).
 */

import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { createKimmLive, IDLE_SLEEP_MS } from "../kimm-live.js";
import { KIMM_IDLE_FPS } from "../kimm-embed.js";
import { fakeEmbedKit, GOOD_GPU } from "./fake-kimm-embed.js";
import {
  type KimmDevice,
  type KimmDeviceWindow,
  type KimmGpuContext,
  type KimmGpuDocument,
  kimmGateReasons,
  kimmMirrorView,
  type KimmMirrorFacts,
  probeGpu,
  readKimmDevice,
} from "../kimm-gates.js";

const DESK: KimmDevice = {
  saveData: false,
  deviceMemory: 8,
  hardwareConcurrency: 8,
  reducedMotion: false,
  webgl2: true,
  maxTextureSize: 16384,
};

describe("kimm-gates", () => {
  test("a capable desktop passes", () => {
    expect(kimmGateReasons(DESK)).toEqual([]);
  });

  test("4 GB and 4 cores pass; under 4 keeps her still", () => {
    expect(kimmGateReasons({ ...DESK, deviceMemory: 4, hardwareConcurrency: 4 })).toEqual([]);
    expect(kimmGateReasons({ ...DESK, deviceMemory: 2, hardwareConcurrency: 2 })).toEqual(["low-memory", "few-cores"]);
  });

  test("an unreported fact is not a failure", () => {
    expect(
      kimmGateReasons({
        ...DESK,
        deviceMemory: undefined,
        hardwareConcurrency: undefined,
        webgl2: undefined,
        maxTextureSize: undefined,
      }),
    ).toEqual([]);
  });

  test("every term keeps her still, each named", () => {
    expect(kimmGateReasons({ ...DESK, saveData: true })).toEqual(["save-data"]);
    expect(kimmGateReasons({ ...DESK, webgl2: false })).toEqual(["no-webgl2"]);
    expect(kimmGateReasons({ ...DESK, maxTextureSize: 2048 })).toEqual(["small-textures"]);
    expect(kimmGateReasons({ ...DESK, maxTextureSize: 4096 })).toEqual([]);
    expect(kimmGateReasons({ ...DESK, reducedMotion: true })).toEqual(["reduced-motion"]);
  });

  test("the renderer's facts are read from navigator and the reduced motion query", () => {
    const queries: string[] = [];
    const win: KimmDeviceWindow = {
      navigator: {
        connection: { saveData: true },
        deviceMemory: 4,
        hardwareConcurrency: 0,
      },
      matchMedia: (query: string) => {
        queries.push(query);
        return { matches: query === "(prefers-reduced-motion: reduce)" };
      },
    };
    expect(readKimmDevice(win)).toEqual({
      saveData: true,
      deviceMemory: 4,
      hardwareConcurrency: undefined,
      reducedMotion: true,
    });
    expect(queries).toEqual(["(prefers-reduced-motion: reduce)"]);
  });

  test("a window without matchMedia reads as no reduced motion", () => {
    const win: KimmDeviceWindow = { navigator: {} };
    expect(readKimmDevice(win)).toEqual({
      saveData: false,
      deviceMemory: undefined,
      hardwareConcurrency: undefined,
      reducedMotion: false,
    });
  });

  test("the GPU probe reads WebGL2's texture size and loses its context", () => {
    let lost = 0;
    const gl: KimmGpuContext = {
      MAX_TEXTURE_SIZE: 3379,
      getParameter: (name: number) => (name === 3379 ? 8192 : 0),
      getExtension: (name: string) =>
        name === "WEBGL_lose_context"
          ? {
              loseContext: () => {
                lost += 1;
              },
            }
          : null,
    };
    const doc = (context: KimmGpuContext | null): KimmGpuDocument => ({
      createElement: () => ({ getContext: () => context }),
    });
    expect(probeGpu(doc(gl))).toEqual({ webgl2: true, maxTextureSize: 8192 });
    expect(lost).toBe(1);
    expect(probeGpu(doc(null))).toEqual({ webgl2: false, maxTextureSize: undefined });
    const throwing: KimmGpuDocument = {
      createElement: () => ({
        getContext: () => {
          throw new Error("no gl");
        },
      }),
    };
    expect(probeGpu(throwing)).toEqual({ webgl2: false, maxTextureSize: undefined });
  });
});

const SEEN: KimmMirrorFacts = {
  enabled: true,
  still: false,
  devicePasses: true,
  live: true,
  seated: true,
  inView: true,
  windowShown: true,
};

describe("kimmMirrorView, her circle's mirror gate", () => {
  test("draws only while every fact holds", () => {
    expect(kimmMirrorView(SEEN)).toBe("live");
  });

  test("stops off screen, in a hidden window, with no seat (her panel hidden) and before she is live", () => {
    expect(kimmMirrorView({ ...SEEN, inView: false })).toBe("idle");
    expect(kimmMirrorView({ ...SEEN, windowShown: false })).toBe("idle");
    expect(kimmMirrorView({ ...SEEN, seated: false })).toBe("idle");
    expect(kimmMirrorView({ ...SEEN, live: false })).toBe("idle");
  });

  test("keeps her chip in a locked window, under reduced motion or Save-Data, and on a refused device", () => {
    expect(kimmMirrorView({ ...SEEN, enabled: false })).toBe("still");
    expect(kimmMirrorView({ ...SEEN, still: true })).toBe("still");
    expect(kimmMirrorView({ ...SEEN, devicePasses: false })).toBe("still");
    // A refusal outranks being seen.
    expect(kimmMirrorView({ ...SEEN, still: true, inView: false })).toBe("still");
  });
});

describe("her idle life while a circle mirrors her (Cloud's D39)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  test("idles at 30 fps instead of sleeping while mirrored, sleeps again once the circle goes", async () => {
    expect(KIMM_IDLE_FPS).toBe(30);
    const kit = fakeEmbedKit();
    const live = createKimmLive({ loaders: kit.loaders, page: kit.page, gpu: GOOD_GPU });
    live.attach(document.createElement("div"), {});
    live.show(true);
    const canvas = document.createElement("canvas");
    const off = live.mirror(canvas, () => ({}));
    await live.start();
    const embed = kit.mounts[0];
    if (embed === undefined) throw new Error("her model never mounted");
    expect(embed.mirrors.has(canvas)).toBe(true);
    expect(embed.awake).toBe(true);
    expect(embed.resting).toBe(false);
    vi.advanceTimersByTime(IDLE_SLEEP_MS);
    // Idle: still awake, at her idle rate.
    expect(embed.awake).toBe(true);
    expect(embed.resting).toBe(true);
    // An event brings her back to the screen's rate.
    live.on("hi");
    expect(embed.resting).toBe(false);
    vi.advanceTimersByTime(IDLE_SLEEP_MS);
    expect(embed.resting).toBe(true);
    // The circle goes: she sleeps, as she did before any circle.
    off();
    expect(embed.mirrors.size).toBe(0);
    expect(embed.awake).toBe(false);
  });

  test("a hidden panel (no seat shown) stops her whatever mirrors", async () => {
    const kit = fakeEmbedKit();
    const live = createKimmLive({ loaders: kit.loaders, page: kit.page, gpu: GOOD_GPU });
    live.attach(document.createElement("div"), {});
    live.show(true);
    live.mirror(document.createElement("canvas"), () => ({}));
    await live.start();
    const embed = kit.mounts[0];
    if (embed === undefined) throw new Error("her model never mounted");
    live.show(false);
    expect(embed.awake).toBe(false);
  });

  test("a mirror taken before she is live draws once she is, and none after she is freed", async () => {
    const kit = fakeEmbedKit();
    const live = createKimmLive({ loaders: kit.loaders, page: kit.page, gpu: GOOD_GPU });
    live.attach(document.createElement("div"), {});
    live.show(true);
    const canvas = document.createElement("canvas");
    live.mirror(canvas, () => ({}));
    await live.start();
    const embed = kit.mounts[0];
    expect(embed?.mirrors.has(canvas)).toBe(true);
    live.destroy();
    expect(embed?.mirrors.size).toBe(0);
  });
});
