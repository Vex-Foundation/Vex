/**
 * NO GLASS, NO BLUR, NO SHADOW, RADIUS 0 - the surface law
 * (docs/design/R3-MINIMAL.md, rules), tested as CSS TEXT.
 *
 * jsdom resolves no cascade and no backdrop-filter, so nothing here can be
 * proven by rendering a component: the invariants live in the stylesheets
 * and are exactly the kind that drift silently. What is pinned:
 *
 *  1. the glass is GONE: the neutralised tier sheet (glass.css) is deleted
 *     and no longer imported, no sheet declares a `.vex-glass-*` class or a
 *     `--vex-glass-*` token, and no renderer source wears a glass class;
 *  2. no stylesheet in the renderer declares a backdrop-filter;
 *  3. the shape law: base.css squares every element with one `!important`
 *     rule, the radius tokens are 0, the shadow tokens are transparent, and
 *     Tailwind's default radius, shadow and blur scales are reset;
 *  4. no print, grain or veil is laid anywhere: the wall and the Vex
 *     sidebar's print window are retired;
 *  5. a compatibility alias outliving its last consumer (dead-code decree:
 *     when this fails, delete the alias in shell.css).
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const globalCssDir = path.join(here, "..");
const stylesDir = path.join(globalCssDir, "..");
const rendererDir = path.join(stylesDir, "..");
const read = (name: string): string => readFileSync(path.join(globalCssDir, name), "utf8");

const shellCss = read("shell.css");
const vexSidebarCss = read("vex-sidebar.css");
const baseCss = read("base.css");
const tokensCss = read("tokens.css");
const indicatorsCss = read("ui-primitives/indicators.css");
const globalsCss = readFileSync(path.join(stylesDir, "globals.css"), "utf8");

/** Strip block comments so a token NAMED in prose is not read as a rule. */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

/** The body of the first rule whose selector text is exactly `selector`. */
function ruleBody(css: string, selector: string): string {
  const source = stripComments(css);
  const at = source.indexOf(`${selector} {`);
  expect(at, `selector "${selector}" not found`).toBeGreaterThanOrEqual(0);
  const open = source.indexOf("{", at);
  const close = source.indexOf("\n}", open);
  return source.slice(open + 1, close);
}

function declarationValue(body: string, property: string): string | undefined {
  // Multi-line values collapse to one space.
  return new RegExp(`(?:^|[\\s;])${property}:\\s*([^;]+);`)
    .exec(body)?.[1]
    ?.trim()
    .replace(/\s+/g, " ");
}

/** Every stylesheet under global-css, recursively, as [relative name, text]. */
function allSheets(): (readonly [string, string])[] {
  const sheets: (readonly [string, string])[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      if (statSync(full).isDirectory()) {
        if (entry !== "__tests__") walk(full);
        continue;
      }
      if (entry.endsWith(".css")) {
        sheets.push([path.relative(globalCssDir, full), readFileSync(full, "utf8")] as const);
      }
    }
  };
  walk(globalCssDir);
  return sheets;
}

const shell = ruleBody(shellCss, '[data-vex-shell="true"]');

/** Every non-test TypeScript source under the renderer, as [relative name, text]. */
function rendererSources(): (readonly [string, string])[] {
  const sources: (readonly [string, string])[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry);
      if (statSync(full).isDirectory()) {
        if (entry !== "__tests__" && entry !== "node_modules") walk(full);
        continue;
      }
      if (/\.tsx?$/.test(entry)) {
        sources.push([path.relative(rendererDir, full), readFileSync(full, "utf8")] as const);
      }
    }
  };
  walk(rendererDir);
  return sources;
}

describe("the glass, retired", () => {
  it("has deleted the tier sheet and dropped its import", () => {
    expect(existsSync(path.join(globalCssDir, "glass.css"))).toBe(false);
    const imports = globalsCss
      .split("\n")
      .filter((line) => line.startsWith("@import"))
      .map((line) => line.trim());
    expect(imports.filter((line) => line.includes("glass"))).toEqual([]);
    // shell.css, which held the tier tokens, stays a plain unlayered import.
    expect(imports).toContain('@import "./global-css/shell.css";');
  });

  it("declares no glass class and no glass token in any sheet", () => {
    const offenders = allSheets().flatMap(([name, css]) => {
      const source = stripComments(css);
      const hits: string[] = [];
      if (/\.vex-glass-[a-z]/.test(source)) hits.push(`${name}: .vex-glass-* class`);
      if (/--vex-glass\b/.test(source)) hits.push(`${name}: --vex-glass* token`);
      return hits;
    });
    expect(offenders).toEqual([]);
  });

  it("puts no glass class on any renderer source", () => {
    const offenders = rendererSources()
      .filter(([, source]) => /\bvex-glass-(?:rail|card|pane|chip|overlay)\b/.test(source))
      .map(([name]) => name);
    expect(offenders).toEqual([]);
  });
});

describe("no backdrop filter in any sheet", () => {
  it("declares no backdrop-filter outside a `none`", () => {
    const offenders = allSheets()
      .flatMap(([name, css]) =>
        [...stripComments(css).matchAll(/backdrop-filter:\s*([^;]+);/g)]
          .filter((match) => match[1]?.trim() !== "none")
          .map((match) => `${name}: ${match[0]}`),
      );
    expect(offenders).toEqual([]);
  });

  it("has retired the mask blur token", () => {
    expect(tokensCss).not.toContain("--vex-mask-blur");
    for (const [name, css] of allSheets()) {
      expect(css, name).not.toContain("var(--vex-mask-blur)");
    }
  });
});

describe("the shape law", () => {
  it("squares every element, pseudo-element and scrollbar part in base.css", () => {
    const source = stripComments(baseCss);
    const rule = /([^{}]+)\{\s*border-radius:\s*0 !important;\s*\}/.exec(source);
    expect(rule, "base.css radius law").not.toBeNull();
    const selectors = (rule?.[1] ?? "").split(",").map((s) => s.trim());
    for (const selector of [
      "*",
      "*::before",
      "*::after",
      "::backdrop",
      "::-webkit-scrollbar-thumb",
      "::-webkit-scrollbar-track",
      "::-webkit-scrollbar-corner",
    ]) {
      expect(selectors).toContain(selector);
    }
  });

  it("names exactly its exceptions: the chat bubbles (her answer in runs), and the profile's avatar circle as SVG geometry", () => {
    // docs/design/H3-DESKTOP.md section 2.4 (VEX Cloud's STYLE 5.5): only
    // the bubbles round, 18 with the speaker's corner sharp at 4. A radius
    // can beat the law only with `!important`; every such declaration in
    // every sheet is one of these, and nothing else.
    const winners = allSheets().flatMap(([name, css]) =>
      [...stripComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter(([, , body]) => /border(?:-[a-z]+)*-radius:[^;]*!important/.test(body ?? ""))
        .map(([, selector, body]) => [name, (selector ?? "").trim().replace(/\s+/g, " "), body ?? ""] as const)
        .filter(([, selector]) => !selector.startsWith("*,")),
    );
    const run = ".vex-reply :is(.vex-answer, .vex-answer-resolve) > .vex-chat-prose >";
    expect(winners.map(([name, selector]) => `${name}: ${selector}`)).toEqual([
      "base.css: .vex-you__body",
      "base.css: .vex-welcome__greeting",
      `base.css: ${run} :is(:first-child, :is(.vex-code-block, .vex-md-table) + *):not(.vex-code-block, .vex-md-table)`,
      `base.css: ${run} :is(:last-child, :has(+ :is(.vex-code-block, .vex-md-table))):not(.vex-code-block, .vex-md-table)`,
    ]);
    expect(winners[0]?.[2]).toContain("border-radius: var(--vex-radius-bubble-you) !important;");
    expect(winners[1]?.[2]).toContain("border-radius: var(--vex-radius-bubble-vex) !important;");
    // Her answer's runs: the top corners on a run's first part, the bottom
    // ones on its last; a code block or a table between runs stays square.
    expect(winners[2]?.[2]).toContain("border-top-left-radius: var(--vex-radius-bubble-corner-speaker) !important;");
    expect(winners[2]?.[2]).toContain("border-top-right-radius: var(--vex-radius-bubble-corner) !important;");
    expect(winners[3]?.[2]).toContain("border-bottom-right-radius: var(--vex-radius-bubble-corner) !important;");
    expect(winners[3]?.[2]).toContain("border-bottom-left-radius: var(--vex-radius-bubble-corner) !important;");
    const room = stripComments(tokensCss);
    expect(declarationValue(room, "--vex-radius-bubble-vex")).toBe("4px 18px 18px 18px");
    expect(declarationValue(room, "--vex-radius-bubble-you")).toBe("18px 4px 18px 18px");
    expect(declarationValue(room, "--vex-radius-bubble-corner")).toBe("18px");
    expect(declarationValue(room, "--vex-radius-bubble-corner-speaker")).toBe("4px");
    // The profile's avatar is a circle drawn as SVG, never a CSS radius:
    // the law leaves it whole, so it needs no exception. The member's
    // picture is clipped to that circle by an SVG clip path, not rounded.
    // (The chat's own avatar left with Phase B: the person's message is the
    // bubble alone.)
    const sources = new Map(rendererSources());
    const profile = path.join("features", "appShell", "PersonAvatar.tsx");
    expect(sources.get(profile), profile).toMatch(/<circle className="vex-prof__disc"/);
    expect(sources.get(profile), profile).toMatch(/<clipPath id=\{clipId\}>/);
    expect(sources.get(path.join("features", "appShell", "SidebarProfile.tsx"))).toMatch(/<PersonAvatar size=\{34\}/);
    const message = path.join("features", "appShell", "TranscriptMessage.tsx");
    expect(sources.get(message), message).not.toMatch(/vex-you__disc/);
    expect(sources.get(message), message).not.toMatch(/PersonAvatar|profile-picture/);
  });

  it("resets Tailwind's radius, shadow and blur scales, and zeroes the app's own names", () => {
    const theme = stripComments(tokensCss.slice(tokensCss.indexOf("@theme {")));
    for (const reset of ["--radius-*: initial;", "--shadow-*: initial;", "--blur-*: initial;"]) {
      expect(theme).toContain(reset);
    }
    for (const token of ["--radius-sm", "--radius-md", "--radius-lg", "--radius-capsule"]) {
      expect(declarationValue(theme, token)).toBe("0px");
    }
    for (const token of ["--shadow-lv1", "--shadow-lv2", "--shadow-lv3"]) {
      // A transparent zero shadow stays valid inside Tailwind's composed
      // box-shadow list, where `none` would void the whole declaration.
      expect(declarationValue(theme, token)).toBe("0 0 #0000");
    }
  });
});

describe("her answer's lists and quotes stay inside her bubble (chat-transcript.css)", () => {
  const css = stripComments(read("chat-transcript.css"));
  const block = (selector: string): string => {
    const at = css.indexOf(`${selector} {`);
    expect(at, `${selector} has a rule`).toBeGreaterThan(-1);
    return css.slice(at, css.indexOf("}", at)).replace(/\s+/g, " ");
  };
  const run = ".vex-reply :is(.vex-answer, .vex-answer-resolve) > .vex-chat-prose >";

  it("indents a top-level list by the run's 16 and the list's 20, so its markers sit inside", () => {
    expect(block(`${run} :is(ul, ol):not(:has(> li.list-none))`)).toContain("padding-left: calc(16px + 20px);");
  });

  it("indents a quote by 16 + 2 + 12 and draws its 2px ink rule 16 in, as a background over the fill", () => {
    const quote = block(`${run} blockquote`);
    expect(quote).toContain("padding-left: calc(16px + 2px + 12px);");
    expect(quote).toContain("border-left: 0;");
    expect(quote).toContain(
      "linear-gradient(var(--vex-alias-accent-primary), var(--vex-alias-accent-primary)) -14px 0 / 2px 100% no-repeat content-box border-box, var(--vex-alias-bubble-vex);",
    );
  });

  it("comes after the run's padding, so it wins at equal weight", () => {
    expect(css.indexOf(`${run} blockquote {`)).toBeGreaterThan(css.indexOf(`${run} * {`));
    expect(css.indexOf(`${run} :is(ul, ol):not(:has(> li.list-none)) {`)).toBeGreaterThan(css.indexOf(`${run} * {`));
  });
});

describe("1px rules only (docs/design/H3-DESKTOP.md section 2.4)", () => {
  it("draws no frame, rule or outline at 1.5px in any sheet", () => {
    // VEX Cloud's SK STYLE 2.3: lines and fills are 1px only. R3's heavier
    // 1.5px ink and blue frames retired; a heavier frame is the ink at 1px.
    const offenders = allSheets().flatMap(([name, css]) =>
      [...stripComments(css).matchAll(/(?:border(?:-[a-z]+)*|outline(?:-width)?):\s*1\.5px[^;]*;/g)].map(
        (match) => `${name}: ${match[0]}`,
      ),
    );
    expect(offenders).toEqual([]);
    expect("border: 1.5px solid x;").toMatch(/(?:border(?:-[a-z]+)*|outline(?:-width)?):\s*1\.5px[^;]*;/);
  });

  it("draws no 1.5px frame through a utility in any renderer source", () => {
    const pattern = /\b(?:border|outline)(?:-[trblxy])?-\[1\.5px\]/;
    expect("x border-b-[1.5px] y").toMatch(pattern);
    const offenders = rendererSources()
      .filter(([, source]) => pattern.test(source))
      .map(([name]) => name);
    expect(offenders).toEqual([]);
  });
});

describe("the retired prints (shell.css, vex-sidebar.css)", () => {
  it("lays no print, grain or veil anywhere: the wall, its veil and the plate's print window are gone", () => {
    const shell = stripComments(shellCss);
    const sidebar = stripComments(vexSidebarCss);
    // The full-window wall and its veil went first, then the left page's
    // print, and with K2 the Vex sidebar's print window (plan rows S8-16 and
    // S8-17): her column is Kimm's section, which draws its own ground.
    expect(shell).not.toMatch(/vex-backdrop-(veil|drift|chronos|celeris)/);
    expect(shell).not.toContain("data-vex-backdrop-dimmed");
    expect(shell).not.toContain(".vex-print");
    expect(sidebar).not.toContain(".vex-vs-plate");
    for (const sheet of [shell, sidebar]) expect(sheet).not.toMatch(/\/art\/(?:plateau|grain)/);
    expect(vexSidebarCss).not.toContain('[data-vex-theme="celeris"]');
  });
});

describe("compatibility aliases", () => {
  /**
   * Every `var(--x)` read in the renderer's PRODUCTION tree, outside
   * shell.css. Test files are not consumers.
   */
  function consumersOf(alias: string): string[] {
    const hits: string[] = [];
    const needle = `var(${alias})`;
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir)) {
        const full = path.join(dir, entry);
        if (statSync(full).isDirectory()) {
          if (entry !== "__tests__") walk(full);
          continue;
        }
        if (!/\.(tsx?|css)$/.test(entry)) continue;
        if (full.endsWith(`global-css${path.sep}shell.css`)) continue;
        if (readFileSync(full, "utf8").includes(needle)) hits.push(path.relative(rendererDir, full));
      }
    };
    walk(rendererDir);
    return hits.sort();
  }

  it.each(["--vex-glass-strong", "--vex-glass-tint-overlay"])(
    "has deleted %s: the overlay sheet paints its own paper",
    (alias) => {
      expect(declarationValue(shell, alias)).toBeUndefined();
      expect(consumersOf(alias)).toEqual([]);
    },
  );

  it.each([
    "--vex-glass",
    "--vex-rail",
    "--vex-rail-strong",
    "--vex-glass-tint-chip",
    "--vex-glass-tint-rail",
    "--vex-glass-tint-card",
    "--vex-glass-tint-pane",
    "--vex-glass-rule",
  ])(
    "has deleted %s, which had no consumer left",
    (alias) => {
      expect(declarationValue(shell, alias)).toBeUndefined();
      expect(consumersOf(alias)).toEqual([]);
    },
  );

});

describe("disclosure body motion (indicators.css)", () => {
  it("mounts the revealed body on the base duration, opacity only, with a reduced-motion collapse", () => {
    const body = ruleBody(indicatorsCss, ".vex-disclosure-body");
    expect(declarationValue(body, "animation")).toBe(
      "vex-disclosure-row-in var(--vex-duration-base) var(--vex-ease-standard)",
    );
    const source = stripComments(indicatorsCss);
    const keyframes = /@keyframes vex-disclosure-row-in\s*\{([\s\S]*?)\n\}/.exec(source);
    expect(keyframes).not.toBeNull();
    const frames = keyframes?.[1] ?? "";
    expect(frames).toContain("opacity: 0;");
    expect(frames).not.toMatch(/\b(width|height|margin|padding|transform):/);
    const reducedBlocks = [...source.matchAll(/@media \(prefers-reduced-motion: reduce\)\s*\{([^}]*\}[^}]*)\}/g)]
      .map((match) => match[1] ?? "");
    const covering = reducedBlocks.find((block) => block.includes(".vex-disclosure-body"));
    expect(covering, "reduced-motion block naming .vex-disclosure-body").toBeDefined();
    expect(covering).toContain("animation: none;");
  });
});
