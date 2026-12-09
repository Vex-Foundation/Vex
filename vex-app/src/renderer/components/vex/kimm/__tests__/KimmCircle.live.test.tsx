/**
 * Her circle mirrors her live figure (`KimmCircle` over `useKimmMirror` and `kimm-live-stage.ts`; Phase B, B4; VEX
 * Cloud's D26, D48), with a stand-in embed and GPU handed through `KimmLiveStageContext`. A circle never loads her:
 * once her model is live in a seat (D2's portrait card here), the circle draws the same frame into its own canvas,
 * framed hair to chin for its mood, and her chip gives way; where she cannot load or there is no seat, the chip stays.
 */

import { act, cleanup, render } from "@testing-library/react";
import type { JSX, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { circleBandOf, circleFitOptions, fitKimm, KIMM_CIRCLE_BAND } from "../kimm-fit.js";
import { createKimmLiveStage, KimmLiveStageContext, type KimmLiveStage } from "../kimm-live-stage.js";
import { KimmCircle } from "../KimmCircle.js";
import { KimmPanel } from "../KimmPanel.js";
import { KIMM_IDLE_FALLBACK_MS } from "../use-kimm-live.js";
import { fakeEmbedKit, flush, GOOD_GPU, type FakeEmbed, type FakeEmbedKit } from "./fake-kimm-embed.js";

const still = vi.hoisted(() => ({ current: false }));
vi.mock("../../../../lib/motion/use-still-frame.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../../lib/motion/use-still-frame.js")>()),
  useStillFrame: () => still.current,
}));

let cores = 8;

beforeEach(() => {
  vi.useFakeTimers();
  still.current = false;
  cores = 8;
  vi.spyOn(navigator, "hardwareConcurrency", "get").mockImplementation(() => cores);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setup(gpu: () => { webgl2: boolean; maxTextureSize: number | undefined } = GOOD_GPU): {
  readonly kit: FakeEmbedKit;
  readonly stage: KimmLiveStage;
  readonly wrap: (node: ReactNode) => JSX.Element;
} {
  const kit = fakeEmbedKit();
  const stage = createKimmLiveStage({ live: { loaders: kit.loaders, page: kit.page, gpu } });
  const wrap = (node: ReactNode): JSX.Element => (
    <KimmLiveStageContext.Provider value={stage}>{node}</KimmLiveStageContext.Provider>
  );
  return { kit, stage, wrap };
}

/** Her circle in the header and, when `card`, her panel's portrait card (the seat that holds her model). */
function scene(mood: "rest" | "hi" | "offer", card: boolean, live = true): JSX.Element {
  return (
    <>
      <KimmCircle mood={mood} live={live} />
      {card ? <KimmPanel mood={mood} figure seat="card" /> : null}
    </>
  );
}

function circle(container: HTMLElement): HTMLElement {
  const el = container.querySelector<HTMLElement>("[data-vex-area='kimm-circle']");
  if (el === null) throw new Error("her circle is missing");
  return el;
}

function canvasOf(container: HTMLElement): HTMLCanvasElement {
  const el = circle(container).querySelector("canvas");
  if (!(el instanceof HTMLCanvasElement)) throw new Error("her circle's mirror is missing");
  return el;
}

function embedOf(kit: FakeEmbedKit): FakeEmbed {
  const embed = kit.mounts[0];
  if (embed === undefined) throw new Error("her model never mounted");
  return embed;
}

/** The renderer goes idle (jsdom has no `requestIdleCallback`: the 2 s fallback) and her load settles. */
async function idle(): Promise<void> {
  act(() => {
    vi.advanceTimersByTime(KIMM_IDLE_FALLBACK_MS);
  });
  await act(async () => {
    await flush();
  });
}

describe("her circle, live", () => {
  it("holds her chip until she is live in a seat, then mirrors her frame into its own canvas", async () => {
    const { kit, wrap } = setup();
    const view = render(wrap(scene("rest", true)));
    expect(circle(view.container).getAttribute("data-kimm-live")).toBe("idle");
    expect(circle(view.container).querySelector("img")).not.toBeNull();
    await idle();
    expect(circle(view.container).getAttribute("data-kimm-live")).toBe("live");
    const embed = embedOf(kit);
    const canvas = canvasOf(view.container);
    expect(embed.mirrors.has(canvas)).toBe(true);
    // One model: the circle took no seat and loaded nothing of its own.
    expect(kit.mounts).toHaveLength(1);
    // Her chip stays under the frame, for the fallback.
    expect(circle(view.container).querySelector("img")).not.toBeNull();
  });

  it("frames her hair to chin, and widens the band for the hand moods", async () => {
    const { kit, wrap } = setup();
    const view = render(wrap(scene("rest", true)));
    await idle();
    const embed = embedOf(kit);
    const fitOf = embed.mirrors.get(canvasOf(view.container));
    if (fitOf === undefined) throw new Error("no mirror");
    expect(circleBandOf("rest")).toEqual(KIMM_CIRCLE_BAND);
    expect(fitKimm(36, 36, fitOf()).s).toBeCloseTo(fitKimm(36, 36, circleFitOptions(KIMM_CIRCLE_BAND)).s, 9);
    view.rerender(wrap(scene("offer", true)));
    expect(fitKimm(36, 36, fitOf()).s).toBeCloseTo(fitKimm(36, 36, circleFitOptions(circleBandOf("offer"))).s, 9);
    // The wider band shows more of her, so she is drawn smaller.
    expect(fitKimm(36, 36, circleFitOptions(circleBandOf("offer"))).s).toBeLessThan(
      fitKimm(36, 36, circleFitOptions(KIMM_CIRCLE_BAND)).s,
    );
  });

  it("keeps her chip with no seat: nothing loads for a circle alone", async () => {
    const { kit, wrap } = setup();
    const view = render(wrap(scene("rest", false)));
    await idle();
    expect(circle(view.container).getAttribute("data-kimm-live")).toBe("idle");
    expect(kit.loads).toBe(0);
  });

  it("gives the mirror up when her panel goes, and her chip stands again", async () => {
    const { kit, wrap } = setup();
    const view = render(wrap(scene("rest", true)));
    await idle();
    const embed = embedOf(kit);
    expect(embed.mirrors.size).toBe(1);
    view.rerender(wrap(scene("rest", false)));
    expect(circle(view.container).getAttribute("data-kimm-live")).toBe("idle");
    expect(embed.mirrors.size).toBe(0);
  });

  it("under reduced motion or Save-Data keeps her chip and mirrors nothing", async () => {
    still.current = true;
    const { kit, wrap } = setup();
    const view = render(wrap(scene("hi", true)));
    await idle();
    expect(circle(view.container).getAttribute("data-kimm-live")).toBe("still");
    expect(kit.loads).toBe(0);
  });

  it("on a weak device keeps her chip", async () => {
    cores = 2;
    const { kit, wrap } = setup();
    const view = render(wrap(scene("hi", true)));
    await idle();
    expect(circle(view.container).getAttribute("data-kimm-live")).toBe("still");
    expect(kit.loads).toBe(0);
  });

  it("where the GPU refuses her keeps her chip", async () => {
    const { kit, wrap } = setup(() => ({ webgl2: false, maxTextureSize: undefined }));
    const view = render(wrap(scene("hi", true)));
    await idle();
    expect(circle(view.container).getAttribute("data-kimm-live")).toBe("idle");
    expect(kit.mounts).toHaveLength(0);
  });

  it("where her load fails keeps her chip", async () => {
    const { kit, wrap } = setup();
    kit.autoReady = false;
    const view = render(wrap(scene("hi", true)));
    await idle();
    expect(circle(view.container).getAttribute("data-kimm-live")).toBe("idle");
  });

  it("a circle that may not mirror draws no canvas at all", async () => {
    const { kit, wrap } = setup();
    const view = render(wrap(scene("rest", true, false)));
    await idle();
    expect(circle(view.container).getAttribute("data-kimm-live")).toBe("still");
    expect(circle(view.container).querySelector("canvas")).toBeNull();
    expect(embedOf(kit).mirrors.size).toBe(0);
  });

  it("stops in a hidden window, and draws again when it is shown", async () => {
    const { kit, wrap } = setup();
    const view = render(wrap(scene("rest", true)));
    await idle();
    const embed = embedOf(kit);
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(circle(view.container).getAttribute("data-kimm-live")).toBe("idle");
    expect(embed.mirrors.size).toBe(0);
    hidden.mockReturnValue(false);
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(circle(view.container).getAttribute("data-kimm-live")).toBe("live");
    expect(embed.mirrors.size).toBe(1);
  });

  it("stops off screen: a circle out of view takes no frame", async () => {
    let report: (seen: boolean) => void = () => undefined;
    class StubObserver {
      constructor(callback: (entries: Array<{ readonly isIntersecting: boolean }>) => void) {
        report = (seen) => callback([{ isIntersecting: seen }]);
      }
      observe(): void {}
      disconnect(): void {}
    }
    vi.stubGlobal("IntersectionObserver", StubObserver);
    try {
      const { kit, wrap } = setup();
      const view = render(wrap(scene("rest", true)));
      await idle();
      const embed = embedOf(kit);
      expect(embed.mirrors.size).toBe(1);
      act(() => {
        report(false);
      });
      expect(circle(view.container).getAttribute("data-kimm-live")).toBe("idle");
      expect(embed.mirrors.size).toBe(0);
      act(() => {
        report(true);
      });
      expect(embed.mirrors.size).toBe(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
