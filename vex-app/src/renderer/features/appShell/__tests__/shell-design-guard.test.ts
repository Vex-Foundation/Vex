/**
 * Shell design-language guard: the V10 "Sepia Counter" law stays locked.
 *
 * The law: components consume SEMANTIC ALIASES ONLY (tokens.css tier 2/3 -
 * the --vex-alias-* vars, their --color-* utility projections, and the
 * shell's --vex-* scope tokens). The palette is paper, ink and ONE blue
 * (#0000c0 by day, the periwinkle at night), and status is shown by FILL,
 * never by colour, so no status hue may be spelled in a component. Depth is
 * a 1px rule, never glass, a shadow or a resting glow. Every retired palette
 * (the cobalt family, the Protocol Desk accent, the gray-blue set, and the
 * tokens-v2 ramp V10 replaced) is banned outright as a raw hex.
 * This test turns each law into a red build instead of a review comment:
 *
 *   1. /backdrop-blur(?!-none)/: no backdrop-filter glass anywhere in the
 *      shell. `backdrop-blur-none` is EXEMPT by the lookahead.
 *   2. /ShinyText|vex-shiny-text/: the shine chrome is dead; nothing may
 *      re-import it.
 *   3. retired hex families: the gray-blue set, the Protocol Desk accent
 *      #3275f8, the retired cobalt pair #1f44ff/#0a23b8, and the tokens-v2
 *      status and accent steps V10 retired (green, amber and red inks, the
 *      blue-400/500 accents). Raw hexes never appear in shell sources - the
 *      static palette lives in tokens.css only (CSS files are outside this
 *      scan by design).
 *   4. /shadow-\[0_0_/: resting glow. Depth never comes from shadows.
 *   5. theme-blind `white`/`black` utilities. A `bg-white/[0.04]` hover or a
 *      `text-white` glyph describes a colour, not a role, so it can only be
 *      right in ONE theme. No pre-shell file is exempt: the Chronos Gate
 *      stands on the themed stage print like every screen after it, and its
 *      white ground captions read the `on-photo` alias.
 *
 * Scope: every non-test .ts/.tsx under features/appShell, plus the three
 * shared primitives the shell composes for popover/dialog chrome and the
 * turn island (components/ui/dialog.tsx, components/ui/select-menu.tsx,
 * components/ui/dynamic-island.tsx), plus - since UIUX round 2 - the whole
 * PRE-SHELL tree (features/{setup,systemCheck,secrets,wizard,docker,compose,
 * database} and components/{onboarding,common}).
 *
 * The pre-shell used to be excluded as "a separate, finished language". That
 * exclusion died with the owner's round-2 decision (2026-08-21): every screen
 * AFTER the Chronos Gate is theme-aware, and since V10 the gate is too (it
 * stands on the same stage print), so the whole pre-shell is bound by the
 * same theme-blind colour law as the shell and deserves the same red build.
 *
 * Sources are read via `import.meta.glob(..., ?raw)` — Vite inlines the
 * file contents at transform time — instead of `node:fs`, so this test
 * typechecks inside the renderer TS project WITHOUT pulling @types/node
 * into the renderer program (the renderer/main type boundary stays clean).
 * A raw text scan (not an AST) is correct here: every banned pattern is a
 * Tailwind class fragment or hex literal that can only appear as text.
 *
 * THE R3 BANS (docs/design/R3-MINIMAL.md section 1, wave 5 cleanup) close
 * the redesign's retirements with their own wider scans. They read from disk
 * with `node:fs`, as the sheet suites beside them do (glass-tokens,
 * micro-label-register), because they reach CSS, docs and the main process,
 * which no renderer glob should inline:
 *
 *   6. no Departure Mono anywhere in the renderer's code or sheets;
 *   7. mono caps only through their register: H3 sets the money card's
 *      field labels in mono caps (docs/design/H3-DESKTOP.md section 2.3), so
 *      a sheet rule may set the mono face with caps only for the field-label
 *      register (`.vex-field-label`) and the tags (`.vex-stamp`, `.vex-tag`);
 *      a call site reaches it through the class, never through a
 *      `font-mono` and `uppercase` pair of utilities. And every caps rule in
 *      a sheet is tracked: H3 never sets caps untracked;
 *   8. no import of the retired eagle modules (the print plate, the flock
 *      engine, its agent state, the sprite classifier) and no reference to
 *      the eagle or bird art;
 *   9. no citation of the retired V10 spread document anywhere in the app;
 *  10. the trading colours (`trade-up`, `trade-down`) only in the Lighter,
 *      Portfolio, Board and Agent Scan sources and their sheets;
 *  11. no colour literal and no primitive in any sheet but tokens.css: a
 *      sheet paints through the alias tier, so a palette change reaches
 *      every surface (the H3 look moved nine sheets' strays onto tokens). The
 *      one exception is the candle pair on the Lighter chart's canvas host;
 *      the terminal's wire-contract slots live in tokens.css itself.
 *
 * The radius, shadow and blur bans stay where they are: the patterns above
 * for the call sites, `styles/global-css/__tests__/glass-tokens.test.ts` for
 * the sheets and the token scales. That suite also holds the shape law's
 * exceptions to exactly the two chat bubbles (base.css), the avatar circle
 * being SVG geometry that needs none.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// ── Scope (glob keys are relative to this __tests__ directory) ────────────
// Transform-time file inlining happens on Vite's side; on slow filesystems
// (WSL drvfs mounts) the IMPORT of this module is the expensive part, not
// the test body — module-level eager globs keep the test itself fast.
const SHELL_SOURCES: Record<string, string> = {
  ...import.meta.glob<string>(["../**/*.ts", "../**/*.tsx", "!../**/__tests__/**"], {
    query: "?raw",
    import: "default",
    eager: true,
  }),
  ...import.meta.glob<string>(
    [
      "../../../components/ui/dialog.tsx",
      "../../../components/ui/select-menu.tsx",
      // The Turn Island's shell primitive: owned source rendered INSIDE the
      // chat column, so the shell's surface law (solid ink + hairlines, never
      // glass, never a resting glow) binds it exactly like an appShell file.
      // It complies today; scanning it keeps that a red build instead of a
      // review comment.
      "../../../components/ui/dynamic-island.tsx",
    ],
    { query: "?raw", import: "default", eager: true },
  ),
  // PRE-SHELL (round 2): the boot stack between first paint and the shell.
  // `features/systemCheck` and `features/runtime` are in scope with the rest
  // because the setup and runtime screens are themed pre-shell surfaces, not
  // dark plates.
  ...import.meta.glob<string>(
    [
      "../../setup/**/*.ts",
      "../../setup/**/*.tsx",
      "../../systemCheck/**/*.ts",
      "../../systemCheck/**/*.tsx",
      "../../secrets/**/*.ts",
      "../../secrets/**/*.tsx",
      "../../wizard/**/*.ts",
      "../../wizard/**/*.tsx",
      "../../runtime/**/*.ts",
      "../../runtime/**/*.tsx",
      "../../database/**/*.ts",
      "../../database/**/*.tsx",
      "../../../components/onboarding/**/*.ts",
      "../../../components/onboarding/**/*.tsx",
      "../../../components/common/**/*.ts",
      "../../../components/common/**/*.tsx",
      "!../../**/__tests__/**",
      "!../../../components/**/__tests__/**",
    ],
    { query: "?raw", import: "default", eager: true },
  ),
};

/** Normalize a glob key to a stable renderer-relative path. */
function normalizeKey(key: string): string {
  if (key.startsWith("../../../components/")) {
    return `components/${key.slice("../../../components/".length)}`;
  }
  if (key.startsWith("../../")) {
    return `features/${key.slice("../../".length)}`;
  }
  return `features/appShell/${key.replace(/^\.\.\//, "")}`;
}

interface BannedPattern {
  readonly name: string;
  readonly regex: RegExp;
}

// NOTE: no `g` flags — each regex is used via .test() per file, and a
// sticky/global regex would carry lastIndex state across files.
const BANNED: readonly BannedPattern[] = [
  { name: "backdrop-blur (glass)", regex: /backdrop-blur(?!-none)/ },
  { name: "ShinyText chrome", regex: /ShinyText|vex-shiny-text/ },
  {
    name: "legacy gray-blue raw hex",
    regex: /#(?:6f91ff|8da5ff|adc0ff|3758ff|4668ff|9bb2ff|4d72ff|b2a3ff)/i,
  },
  { name: "resting glow shadow", regex: /shadow-\[0_0_/ },
  // Signal Tape foundation (§0.4): the retired indigo/violet accent and the
  // re-introduction in shell sources is a red build.
  { name: "legacy indigo/violet accent", regex: /#(?:6366f1|8b5cf6)/i },
  { name: "raw pin/warn status hex", regex: /#(?:ffd35c|ffce5a|f0a0a0)/i },
  // Landing rebrand: the Protocol Desk accent root retired repo-wide in the
  // shell — components go through var(--vex-accent*).
  { name: "retired Protocol Desk accent (#3275f8)", regex: /#3275f8/i },
  // Tokens v2 (2026-08-20): the cobalt #1f44ff/#0a23b8 family is retired in
  // favour of the #0000c0-rooted blue ramp, which lives ONLY in tokens.css
  // (CSS is out of this scan's scope). Any raw re-introduction in shell
  // sources is a red build — fix the file with var(), never whitelist.
  { name: "retired cobalt accent (#1f44ff/#0a23b8)", regex: /#(?:1f44ff|0a23b8)/i },
  // V10 (status by fill): the tokens-v2 status inks and washes (green, amber,
  // red, in both rooms) and the blue-400/500 accents are retired with the
  // ramp that held them. A component that spells one re-introduces a status
  // hue or a second blue the alias tier no longer has - use the aliases.
  {
    name: "retired tokens-v2 status or accent hex",
    regex:
      /#(?:1fb954|137033|e6f8ec|12301d|febc2e|b97e08|8f6108|fdf3dd|2e2618|f26d6d|ef4444|b33333|fdeaea|3a1518|7a8cff|2b3eff|a9b8ff|d4dcff|e9edff|131a4d)\b/i,
  },
  // UIUX round 2 (owner QA 2026-08-21): a `white`/`black` Tailwind colour is
  // theme-BLIND - it says nothing about the surface under it, so a
  // `hover:bg-white/[0.05]` hover or a `bg-white/[0.02]` plate that reads on
  // chronos is invisible on celeris, and a `text-white` glyph on the chronos
  // accent (light blue-400) lands near 2:1. The theme-aware families are
  // `interactive-hover`/`interactive-active` (washes), `surface-*` (plates),
  // `line-*` (strokes) and `ink-on-accent`/`ink-on-primary`/`ink-on-chrome`
  // (text painted on a known fill). The alpha forms are covered by the same
  // pattern: `bg-white/[0.05]` matches on the utility, not the value.
  {
    name: "theme-blind white literal",
    regex:
      /(?<![\w-])(?:bg|text|border|ring|fill|stroke|from|via|to|divide|outline|caret|decoration|placeholder|accent|shadow)-white(?![\w-])/,
  },
  {
    name: "theme-blind black literal",
    regex:
      /(?<![\w-])(?:bg|text|border|ring|fill|stroke|from|via|to|divide|outline|caret|decoration|placeholder|accent|shadow)-black(?![\w-])/,
  },
  // R3-F3 micro-label register (2026-08-21): Doto retired app-wide. The face,
  // its `--font-doto` token, its `@font-face` and its woff2 files are gone, so
  // the old `font-doto` utility no longer compiles to anything and banning it
  // is moot - what a stale edit CAN still write is the DEAD CLASS NAME, which
  // silently styles nothing. `.vex-micro-label` (+ `--wide`) in
  // type.css is the register; `.vex-doto-chip` is retired outright
  // (owner decision 2: no backing plate under a micro label). Both names are a
  // red build here - rename the call site, never whitelist.
  {
    name: "dead Doto class name (use .vex-micro-label)",
    regex: /\bvex-doto-(?:label|chip)\b|\bfont-doto\b/,
  },
  // The class sets no color on purpose (this sheet is unlayered and would beat
  // the call site's `text-*` utility), so the floor TIER is enforced here:
  // at 11px a stamp needs the readable tier, and `text-ink-tertiary` /
  // `text-ink-caption` sit below it. `text-ink-secondary` is the floor. Variant-
  // prefixed tiers (`disabled:text-ink-tertiary`, `hover:...`) are EXEMPT by
  // the lookbehind - a receding disabled state is the correct use of tertiary.
  // Limitation: the scan is per class string, so it catches the common
  // single-literal case, not a tier assembled across a conditional expression.
  {
    name: "micro label below the ink-secondary floor tier",
    regex:
      /vex-micro-label[^"'`]*(?<![:-])text-ink-(?:tertiary|caption)|(?<![:-])text-ink-(?:tertiary|caption)[^"'`]*vex-micro-label/,
  },
  // MOTION-POLICY, the CSP half (B5.2 motion pass). The renderer serves
  // `style-src 'self'`, and CSP treats PARSING A STRING into style
  // declarations as an inline style: `setAttribute("style", ...)` and
  // `element.style.cssText = ...` are refused at runtime, with no build error
  // and no type error to catch them first. Single CSSOM property writes
  // (`el.style.width = ...`, `setProperty("--x", ...)`) and React's
  // `style={{...}}` prop are NOT refused - React commits those property by
  // property - which is why the JSX form stays legal and is used freely in
  // this tree. That distinction is the whole rule, so the ban names the two
  // string-parsing forms and nothing else.
  {
    name: "CSP-refused inline style string (MOTION-POLICY)",
    regex: /setAttribute\(\s*["'`]style["'`]|\.style\.cssText\s*=/,
  },
];

/**
 * Sanctioned exceptions. Keep this list EMPTY-by-default: fix the source
 * before whitelisting. Each entry exempts ONE (file, pattern) pair.
 */
interface WhitelistEntry {
  /** Path relative to vex-app/src/renderer, posix separators. */
  readonly file: string;
  /** Must equal a BannedPattern.name. */
  readonly pattern: string;
  readonly reason: string;
}

const WHITELIST: readonly WhitelistEntry[] = [
  // REMOVED (glass redesign, 2026-09-04): both left rails - the sessions
  // sidebar (SessionsList.tsx) and the Studio rail (StudioSidebar.tsx) - wear
  // the `.vex-glass-rail` class from styles/global-css/glass.css, so the
  // utility no longer appears in either file and their entries would be stale
  // sanctions. (R3 deleted glass.css and its classes outright; nothing in the
  // app is glass any more.)
  // REMOVED (composer rebuild, owner decree 2026-07-29): the Signal Console
  // composer and its starter-chips band were the third and seventh sanctioned
  // glass surfaces. Both are now SOLID ink (--vex-surface-1) with a flat
  // --vex-line border, so neither carries backdrop-blur any more and their
  // exemptions were dead entries. The glass roster is back to: the two side
  // rails, the profile menu, the Dialog base, and
  // the portfolio cards. The banned list itself is unchanged.
  // REMOVED (overlay sheet, V10): the ShellScreen overlays are one paper
  // sheet (overlay.css) with no backdrop-blur, so their glass sanction is gone.
  // REMOVED (left page, V10): the profile row is a plain row on the print or
  // on paper (SidebarProfile.tsx), its menu a square paper card; neither
  // carries backdrop-blur, so the profile's glass sanction is gone.
  // REMOVED (V10 pre-shell, WP13): the Chronos Gate's two theme-blind
  // white literals (the corner stamp and the act status line on the
  // invariant cobalt plate). The cobalt plate is gone: the gate stands on
  // the themed stage print, and its ground captions read the `on-photo`
  // alias, so neither file spells a white literal and both entries went
  // together, as their own reasons asked.
  // REMOVED (rebrand phase 1, 2026-08-20): the Dialog base is a solid
  // layer-2 card on tokens v2 - its backdrop-blur exemption became inert
  // when the glass chrome retired, so the entry is deleted rather than
  // kept as a stale sanction.
  // REMOVED (rebrand phase 3, 2026-08-20): PortfolioCard is a solid
  // layer-1 card on tokens v2 (border + lv1 shadow) — its backdrop-blur
  // exemption became inert when the glass chrome retired, so the entry is
  // deleted rather than kept as a stale sanction. Glass remains sanctioned
  // ONLY on the two side rails, the ShellScreen overlays, and the profile
  // menu.
];

interface Violation {
  readonly file: string;
  readonly pattern: string;
}

function scanSource(file: string, source: string): Violation[] {
  const violations: Violation[] = [];
  for (const banned of BANNED) {
    if (!banned.regex.test(source)) continue;
    const whitelisted = WHITELIST.some(
      (w) => w.file === file && w.pattern === banned.name,
    );
    if (!whitelisted) violations.push({ file, pattern: banned.name });
  }
  return violations;
}

describe("shell design guard (V10)", () => {
  // Explicit I/O budget: importing this module inlines every appShell
  // source file — I/O-bound at transform time, and the default 5s test
  // timeout is not generous on slow filesystems (WSL drvfs mounts). The
  // longer timeout does not weaken the guard; the assertion stays
  // byte-identical.
  it(
    "no shell source file uses glass, shine, legacy hexes, or resting glow",
    { timeout: 60_000 },
    () => {
      const entries = Object.entries(SHELL_SOURCES);
      // Sanity: the globs actually found the appShell tree + both extras.
      expect(entries.length).toBeGreaterThan(10);
      const files = entries.map(([key]) => normalizeKey(key));
      expect(files).toContain("components/ui/dialog.tsx");
      expect(files).toContain("components/ui/select-menu.tsx");
      // ... and the pre-shell trees round 2 added, so a broken glob cannot
      // silently shrink the scope back to the shell.
      expect(files).toContain("features/setup/ChronosGate.tsx");
      expect(files).toContain("features/secrets/UnlockScreen.tsx");
      expect(files).toContain("components/common/OpenLogsLink.tsx");
      for (const tree of [
        "features/systemCheck/",
        "features/wizard/",
        "features/runtime/",
        "features/database/",
        "components/onboarding/",
      ]) {
        expect(
          files.some((f) => f.startsWith(tree)),
          `pre-shell tree not scanned: ${tree}`,
        ).toBe(true);
      }
      // No test file may leak into the scan (the negative globs above).
      expect(files.filter((f) => f.includes("__tests__"))).toEqual([]);

      const violations: Violation[] = [];
      for (const [key, source] of entries) {
        violations.push(...scanSource(normalizeKey(key), source));
      }

      // If this fails: replace the offending chrome with the --vex-* tokens
      // (accent → var(--vex-accent), readable blue text → --vex-accent-text,
      // borders → --vex-accent-border[-strong], fills → --vex-accent-fill-*)
      // — do NOT add a whitelist entry unless the file is a shared primitive
      // whose default is overridden at every shell call site.
      const rendered = violations.map((v) => `${v.file} :: ${v.pattern}`);
      expect(rendered).toEqual([]);

      // Stale-whitelist check: every entry must point at a scanned file.
      for (const entry of WHITELIST) {
        expect(files, `stale whitelist entry: ${entry.file}`).toContain(
          entry.file,
        );
        expect(BANNED.map((b) => b.name)).toContain(entry.pattern);
      }
    },
  );

  // ── Pattern self-tests (mutation coverage for the lookahead subtlety) ──
  const matchNames = (source: string): readonly string[] =>
    BANNED.filter((b) => b.regex.test(source)).map((b) => b.name);

  it("flags real glass but NOT the sanctioned backdrop-blur-none override", () => {
    expect(matchNames("backdrop-blur-2xl")).toContain("backdrop-blur (glass)");
    expect(matchNames("backdrop:backdrop-blur-sm")).toContain(
      "backdrop-blur (glass)",
    );
    expect(matchNames("backdrop:backdrop-blur-none")).toEqual([]);
  });

  it("flags the legacy hex family case-insensitively, not the accent", () => {
    expect(matchNames("text-[#8da5ff]")).toContain("legacy gray-blue raw hex");
    expect(matchNames("bg-[#6F91FF]")).toContain("legacy gray-blue raw hex");
    // The retired Protocol Desk accent is now itself a banned legacy hex.
    expect(matchNames("bg-[#3275F8]")).toContain(
      "retired Protocol Desk accent (#3275f8)",
    );
  });

  it("flags the retired cobalt accent family (tokens v2 law)", () => {
    expect(matchNames("bg-[#1f44ff]")).toContain(
      "retired cobalt accent (#1f44ff/#0a23b8)",
    );
    expect(matchNames("text-[#0A23B8]")).toContain(
      "retired cobalt accent (#1f44ff/#0a23b8)",
    );
    // The new accent is consumed as aliases, never as a raw hex.
    expect(matchNames("text-[var(--color-accent-primary)]")).toEqual([]);
    expect(matchNames("var(--vex-accent)")).toEqual([]);
  });

  it("flags the tokens-v2 status and accent hexes V10 retired", () => {
    for (const hex of ["#1fb954", "#FEBC2E", "#f26d6d", "#b33333", "#7a8cff", "#2b3eff"]) {
      expect(matchNames(`text-[${hex}]`)).toContain("retired tokens-v2 status or accent hex");
    }
    // The V10 primitives are consumed as aliases, and even the one blue is
    // never spelled in a component; but a longer hex that merely starts with
    // a retired one is not that colour.
    expect(matchNames("text-[var(--color-accent-primary)]")).toEqual([]);
    expect(matchNames("#7a8cff00")).toEqual([]);
  });

  it("flags the retired indigo/violet accent and raw pin/warn status hexes", () => {
    expect(matchNames("bg-[#6366f1]")).toContain("legacy indigo/violet accent");
    expect(matchNames("text-[#8B5CF6]")).toContain(
      "legacy indigo/violet accent",
    );
    expect(matchNames("text-[#ffd35c]")).toContain("raw pin/warn status hex");
    expect(matchNames("text-[#ffce5a]")).toContain("raw pin/warn status hex");
    expect(matchNames("text-[#f0a0a0]")).toContain("raw pin/warn status hex");
    // The accent root and the new semantic tokens are NOT raw-hex violations.
    expect(matchNames("text-[var(--vex-pin)]")).toEqual([]);
  });

  it("flags theme-blind white/black utilities, in every alpha and variant form", () => {
    expect(matchNames("text-white")).toContain("theme-blind white literal");
    expect(matchNames("hover:bg-white/[0.05]")).toContain(
      "theme-blind white literal",
    );
    expect(matchNames("border-white/[0.08]")).toContain(
      "theme-blind white literal",
    );
    expect(matchNames("bg-black/70")).toContain("theme-blind black literal");
    expect(matchNames("text-black")).toContain("theme-blind black literal");
    // The theme-aware replacements are what the law asks for, so none of
    // them may trip the pattern - including the ink-on-* names that end in
    // a word the regex must not treat as the colour.
    for (const ok of [
      "bg-interactive-hover",
      "hover:bg-interactive-hover",
      "text-ink-on-accent",
      "bg-ink-on-accent",
      "text-ink-on-chrome",
      "border-line-2",
      "bg-mask-1",
      "bg-surface-1",
    ]) {
      expect(matchNames(ok)).toEqual([]);
    }
    // Prose in a file header is not a class: the pattern is anchored on the
    // utility prefix, so an ordinary hyphenated word does not trip it.
    expect(matchNames("an off-white plate, a coal-black rail")).toEqual([]);
  });

  it("flags the retired Doto names but not the live register", () => {
    for (const dead of [
      'className="font-doto text-[10px]"',
      'className="vex-doto-label uppercase"',
      'className="vex-doto-chip"',
    ]) {
      expect(matchNames(dead)).toContain(
        "dead Doto class name (use .vex-micro-label)",
      );
    }
    // The live register is the sanctioned class; it must not self-trigger.
    expect(matchNames('className="vex-micro-label uppercase"')).toEqual([]);
    expect(
      matchNames('className="vex-micro-label vex-micro-label--wide"'),
    ).toEqual([]);
  });

  it("flags a micro label below the ink-secondary floor tier, in either order", () => {
    expect(
      matchNames('className="vex-micro-label uppercase text-ink-tertiary"'),
    ).toContain("micro label below the ink-secondary floor tier");
    expect(
      matchNames('className="text-ink-caption vex-micro-label uppercase"'),
    ).toContain("micro label below the ink-secondary floor tier");
    // The floor tier itself is fine, as is a receding DISABLED/hover state.
    expect(
      matchNames('className="vex-micro-label uppercase text-ink-secondary"'),
    ).toEqual([]);
    expect(
      matchNames(
        'className="vex-micro-label text-accent-primary disabled:text-ink-tertiary"',
      ),
    ).toEqual([]);
    // A tertiary tier on the 10px CAPTION register is untouched by this rule:
    // `.vex-micro` is a different class with a different contract.
    expect(matchNames('className="vex-micro text-ink-tertiary"')).toEqual([]);
  });

  it("flags resting glow and shine chrome", () => {
    expect(matchNames("shadow-[0_0_80px_rgba(22,68,190,0.28)]")).toContain(
      "resting glow shadow",
    );
    expect(matchNames('import { ShinyText } from "x"')).toContain(
      "ShinyText chrome",
    );
    expect(matchNames("vex-shiny-text")).toContain("ShinyText chrome");
    // Directional hover shadows are not resting glow.
    expect(matchNames("shadow-[0_2px_8px]")).toEqual([]);
  });
});

// ── The R3 bans (docs/design/R3-MINIMAL.md section 1) ─────────────────────
// Read from disk: these scans reach the sheets, the docs and the main
// process, which the eager globs above deliberately leave out.

const HERE = path.dirname(fileURLToPath(import.meta.url));
/** `vex-app/src/renderer`. */
const RENDERER_DIR = path.resolve(HERE, "..", "..", "..");
/** `vex-app`. */
const APP_DIR = path.resolve(RENDERER_DIR, "..", "..");
const GLOBAL_CSS_DIR = path.join(RENDERER_DIR, "styles", "global-css");

const SKIPPED_DIRS = new Set(["node_modules", "dist", "out", "release", ".vite"]);

interface Collected {
  /** Posix path relative to the walk's base. */
  readonly file: string;
  readonly text: string;
}

/** Every file under `dir` with one of `extensions`, relative to `base`. */
function collect(
  dir: string,
  base: string,
  extensions: readonly string[],
  includeTests: boolean,
): Collected[] {
  const found: Collected[] = [];
  const walk = (current: string): void => {
    for (const entry of readdirSync(current)) {
      const full = path.join(current, entry);
      if (statSync(full).isDirectory()) {
        if (SKIPPED_DIRS.has(entry)) continue;
        if (!includeTests && entry === "__tests__") continue;
        walk(full);
        continue;
      }
      if (!extensions.some((ext) => entry.endsWith(ext))) continue;
      if (!includeTests && /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(entry)) continue;
      found.push({
        file: path.relative(base, full).split(path.sep).join("/"),
        text: readFileSync(full, "utf8"),
      });
    }
  };
  walk(dir);
  return found;
}

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

const RENDERER_CODE = collect(RENDERER_DIR, RENDERER_DIR, [".ts", ".tsx"], false);
const RENDERER_SHEETS = collect(GLOBAL_CSS_DIR, GLOBAL_CSS_DIR, [".css"], false);

// 6. The pixel font.
const DEPARTURE = /Departure Mono|departure-mono/i;

// 7. Mono caps. One class string (no quote in between) holding both utilities,
// in either order; a variant prefix (`md:uppercase`) counts.
const MONO_CAPS_CLASS =
  /["'`][^"'`\n]*(?<![\w-])font-mono(?![\w-])[^"'`\n]*(?<![\w-])uppercase(?![\w-])|["'`][^"'`\n]*(?<![\w-])uppercase(?![\w-])[^"'`\n]*(?<![\w-])font-mono(?![\w-])/;
/**
 * The registers allowed mono caps: the tags (ui-primitives/marks.css) and the
 * money card's field labels (type.css).
 */
const TAG_SELECTOR = /\.vex-(?:stamp|tag|field-label)\b/;

/**
 * Each rule in the sheet that sets caps with no tracking, by selector. The
 * shared tag and stamp rule is exempt: its two variants set the tracking.
 */
function untrackedCapsRules(css: string): string[] {
  const offenders: string[] = [];
  for (const match of stripCssComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = (match[1] ?? "").trim();
    const body = match[2] ?? "";
    if (!/text-transform:\s*uppercase/.test(body)) continue;
    if (/letter-spacing:/.test(body)) continue;
    if (/^\.vex-stamp,\s*\.vex-tag$/.test(selector)) continue;
    offenders.push(selector);
  }
  return offenders;
}

/** Each rule in the sheet whose body sets the mono face and caps, by selector. */
function monoCapsRules(css: string): string[] {
  const offenders: string[] = [];
  for (const match of stripCssComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selector = (match[1] ?? "").trim();
    const body = match[2] ?? "";
    if (TAG_SELECTOR.test(selector)) continue;
    const mono = /font-family:[^;]*var\(--font-mono\)/.test(body);
    if (mono && /text-transform:\s*uppercase/.test(body)) offenders.push(selector);
  }
  return offenders;
}

// 8. The retired eagle modules, renderer-relative and without an extension.
const RETIRED_MODULES = new Set([
  "components/pixel/PrintPlate",
  "components/pixel/flock-engine",
  "components/pixel/agent-state",
  "components/pixel/useDeskAgentState",
  "lib/pixel/sprite",
  "dev/print-plate/harness",
]);
const RETIRED_ART = /\/art\/(?:eagle\.png|birds\/)/;
const IMPORT_SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'`])([^"'`\n]+)\1/g;

/** The renderer-relative module a specifier in `file` names, or null for a package. */
function resolveSpecifier(file: string, specifier: string): string | null {
  let target: string;
  if (specifier.startsWith("@/")) target = specifier.slice(2);
  else if (specifier.startsWith(".")) target = path.posix.join(path.posix.dirname(file), specifier);
  else return null;
  return path.posix.normalize(target).replace(/\.(?:js|jsx|ts|tsx)$/, "");
}

function retiredImports(file: string, source: string): string[] {
  const hits: string[] = [];
  for (const match of source.matchAll(IMPORT_SPECIFIER)) {
    const resolved = resolveSpecifier(file, match[2] ?? "");
    if (resolved !== null && RETIRED_MODULES.has(resolved)) hits.push(resolved);
  }
  return hits;
}

// 9. The retired V10 spread document, spelled in parts so this file does not
// cite it.
const V10_DOC = new RegExp(`${["V10", "SPREAD"].join("-")}\\.md`);

// 10. The trading colours, on trading values only (R3-MINIMAL.md section 1.2).
const TRADE_COLOUR = /(?<![a-z])trade-(?:up|down)(?![a-z])/;
/** Renderer sources that draw trading values: the four money surfaces. */
const TRADE_SOURCE_PREFIXES: readonly string[] = [
  "features/appShell/lighterTrading/",
  "features/appShell/Board/",
  "features/appShell/book/",
  "features/appShell/screens/agent-scan/",
  "features/appShell/screens/AgentScanScreen.tsx",
  "features/appShell/screens/BoardScreen.tsx",
  "features/appShell/screens/PortfolioScreen.tsx",
];
/** Their sheets (the Lighter PnL card's among them), plus tokens.css, which declares the pair. */
function isTradeSheet(file: string): boolean {
  return (
    file === "tokens.css" ||
    file === "book.css" ||
    file === "board.css" ||
    file === "board-layout.css" ||
    file === "market-picker.css" ||
    file === "chart-tools.css" ||
    file === "trade-ticket-controls.css" ||
    file === "pnl-card.css" ||
    file.startsWith("lighter-")
  );
}
function isTradeSource(file: string): boolean {
  return TRADE_SOURCE_PREFIXES.some((prefix) => file.startsWith(prefix));
}

/** 11. Colour literals and primitives in a declaration value. */
const COLOUR_LITERAL = /#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(|\boklch\(/i;
const PRIMITIVE_REF = /var\(--color-(?:white|black|paper|blue|blue-hi|night-0|night|night-1|night-2|type-2|type-3|peri|peri-hi|candle-up|candle-down|h3-[a-z0-9-]+)\)/;
/** The sanctioned primitive references outside tokens.css, by file and property. */
const PRIMITIVE_EXCEPTIONS = new Set([
  "lighter-tokens.css :: --lit-candle-up",
  "lighter-tokens.css :: --lit-candle-down",
]);

/** Each declaration in a sheet that spells a colour or reaches a primitive. */
function strayColours(file: string, css: string): string[] {
  const offenders: string[] = [];
  for (const match of stripCssComments(css).matchAll(/([a-z-]+)\s*:\s*([^;{}]+);/gi)) {
    const property = match[1] ?? "";
    const value = (match[2] ?? "").replace(/url\([^)]*\)/g, "");
    if (COLOUR_LITERAL.test(value)) offenders.push(`${file} :: ${property}: ${value.trim()}`);
    else if (PRIMITIVE_REF.test(value) && !PRIMITIVE_EXCEPTIONS.has(`${file} :: ${property}`)) {
      offenders.push(`${file} :: ${property}: ${value.trim()}`);
    }
  }
  return offenders;
}

describe("shell design guard (R3 bans)", () => {
  it("scans the renderer's code and sheets", () => {
    // Sanity: a broken walk cannot silently pass every ban below.
    expect(RENDERER_CODE.length).toBeGreaterThan(500);
    expect(RENDERER_CODE.map((c) => c.file)).toContain("features/appShell/AppShell.tsx");
    expect(RENDERER_CODE.filter((c) => c.file.includes("__tests__"))).toEqual([]);
    expect(RENDERER_SHEETS.map((c) => c.file)).toEqual(
      expect.arrayContaining(["tokens.css", "type.css", "ui-primitives/marks.css"]),
    );
  });

  it("ships no Departure Mono in any renderer source or sheet", { timeout: 60_000 }, () => {
    const html = collect(RENDERER_DIR, RENDERER_DIR, [".html"], false);
    const offenders = [...RENDERER_CODE, ...html, ...RENDERER_SHEETS]
      .filter((c) => DEPARTURE.test(c.text))
      .map((c) => c.file);
    expect(offenders).toEqual([]);
  });

  it("sets mono caps only through the field-label register and the tags", () => {
    const classes = RENDERER_CODE.filter((c) => MONO_CAPS_CLASS.test(c.text)).map((c) => c.file);
    const rules = RENDERER_SHEETS.flatMap((c) =>
      monoCapsRules(c.text).map((selector) => `${c.file} :: ${selector}`),
    );
    expect([...classes, ...rules]).toEqual([]);
    // The register exists, so the allowance is not a hole.
    const type = RENDERER_SHEETS.find((c) => c.file === "type.css")?.text ?? "";
    expect(stripCssComments(type)).toMatch(/\.vex-field-label \{[^}]*font-family: var\(--font-mono\);[^}]*text-transform: uppercase;/);
  });

  it("tracks every caps rule in every sheet", () => {
    const rules = RENDERER_SHEETS.flatMap((c) =>
      untrackedCapsRules(c.text).map((selector) => `${c.file} :: ${selector}`),
    );
    expect(rules).toEqual([]);
  });

  it("sets no display type in the retired serif: no sheet reads it, and its token names the sans", () => {
    // docs/design/H3-DESKTOP.md section 2.3: Instrument Serif retires and
    // display type is the sans. The `font-serif` utility's call sites keep
    // compiling because the token names the display sans; a sheet rule never
    // spells it.
    const serifRules = RENDERER_SHEETS.filter(
      (c) => c.file !== "tokens.css" && stripCssComments(c.text).includes("var(--font-serif)"),
    ).map((c) => c.file);
    expect(serifRules).toEqual([]);
    const tokens = RENDERER_SHEETS.find((c) => c.file === "tokens.css")?.text ?? "";
    expect(stripCssComments(tokens)).toMatch(/--font-serif:\s*var\(--font-display\);/);
    expect(stripCssComments(tokens)).toMatch(/--font-display:\s*var\(--font-sans\);/);
  });

  it("imports none of the retired eagle modules and loads none of their art", () => {
    const offenders = RENDERER_CODE.flatMap((c) =>
      retiredImports(c.file, c.text).map((module) => `${c.file} -> ${module}`),
    );
    const art = [...RENDERER_CODE, ...RENDERER_SHEETS]
      .filter((c) => RETIRED_ART.test(c.text))
      .map((c) => `${c.file} -> eagle or bird art`);
    expect([...offenders, ...art]).toEqual([]);
  });

  it("cites the retired V10 spread document nowhere in the app", { timeout: 60_000 }, () => {
    const extensions = [".ts", ".tsx", ".css", ".html", ".md", ".mjs", ".js", ".json", ".yml"];
    const scanned = [
      ...collect(path.join(APP_DIR, "src"), APP_DIR, extensions, true),
      ...collect(path.join(APP_DIR, "e2e"), APP_DIR, extensions, true),
      ...collect(path.join(APP_DIR, "docs"), APP_DIR, extensions, true),
      ...collect(path.join(APP_DIR, "scripts"), APP_DIR, extensions, true),
      ...readdirSync(APP_DIR)
        .filter((entry) => entry.endsWith(".md"))
        .map((entry) => ({ file: entry, text: readFileSync(path.join(APP_DIR, entry), "utf8") })),
    ];
    expect(scanned.length).toBeGreaterThan(1000);
    expect(scanned.map((c) => c.file)).toContain("docs/design/R3-MINIMAL.md");
    const offenders = scanned.filter((c) => V10_DOC.test(c.text)).map((c) => c.file);
    expect(offenders).toEqual([]);
  });

  it("spells no colour and reaches no primitive in any sheet but tokens.css", () => {
    const offenders = RENDERER_SHEETS.filter((c) => c.file !== "tokens.css").flatMap((c) =>
      strayColours(c.file, c.text),
    );
    expect(offenders).toEqual([]);
  });

  it("reads a stray colour in every form it takes, and lets the aliases and the candle host pass", () => {
    expect(strayColours("x.css", ".a { color: #a3abff; }")).toHaveLength(1);
    expect(strayColours("x.css", ".a { --sel: rgba(163, 171, 255, 0.1); }")).toHaveLength(1);
    expect(strayColours("x.css", ".a { background: var(--color-night-0); }")).toHaveLength(1);
    expect(strayColours("x.css", ".a { background: var(--color-h3-ground); }")).toHaveLength(1);
    expect(strayColours("x.css", ".a { color: var(--vex-alias-label-primary); }")).toEqual([]);
    expect(strayColours("x.css", ".a { background: url(/art/kimm/strip.webp); }")).toEqual([]);
    expect(strayColours("x.css", "html, body, #root { height: 100%; }")).toEqual([]);
    expect(
      strayColours("lighter-tokens.css", ".c { --lit-candle-up: var(--color-candle-up); }"),
    ).toEqual([]);
  });

  it("keeps the trading colours on the Lighter, Portfolio, Board and Agent Scan surfaces", () => {
    const sources = RENDERER_CODE.filter(
      (c) => TRADE_COLOUR.test(c.text) && !isTradeSource(c.file),
    ).map((c) => c.file);
    const sheets = RENDERER_SHEETS.filter(
      (c) => TRADE_COLOUR.test(stripCssComments(c.text)) && !isTradeSheet(c.file),
    ).map((c) => c.file);
    expect([...sources, ...sheets]).toEqual([]);
  });

  // ── Pattern self-tests ──
  it("reads mono caps in either order and in a variant, never across two strings", () => {
    expect(MONO_CAPS_CLASS.test('className="font-mono text-[10px] uppercase"')).toBe(true);
    expect(MONO_CAPS_CLASS.test("cn('uppercase tracking-wide font-mono')")).toBe(true);
    expect(MONO_CAPS_CLASS.test('className="font-mono md:uppercase"')).toBe(true);
    expect(MONO_CAPS_CLASS.test('className="font-mono vex-num"')).toBe(false);
    expect(MONO_CAPS_CLASS.test('className="uppercase tracking-[0.1em]"')).toBe(false);
    expect(MONO_CAPS_CLASS.test('cn("font-mono",\n  "uppercase")')).toBe(false);
    expect(MONO_CAPS_CLASS.test('className="font-mono-ish not-uppercase"')).toBe(false);
  });

  it("flags a mono caps rule but lets a tag and the field-label register keep theirs", () => {
    expect(
      monoCapsRules(".x { font-family: var(--font-mono); text-transform: uppercase; }"),
    ).toEqual([".x"]);
    expect(
      monoCapsRules(".vex-tag, .vex-stamp { font-family: var(--font-mono); text-transform: uppercase; }"),
    ).toEqual([]);
    expect(
      monoCapsRules(".vex-field-label { font-family: var(--font-mono); text-transform: uppercase; }"),
    ).toEqual([]);
    expect(untrackedCapsRules(".x { text-transform: uppercase; }")).toEqual([".x"]);
    expect(untrackedCapsRules(".x { text-transform: uppercase; letter-spacing: 0.08em; }")).toEqual([]);
    expect(untrackedCapsRules(".vex-stamp,\n.vex-tag { text-transform: uppercase; }")).toEqual([]);
    expect(monoCapsRules(".x { font-family: var(--font-sans); text-transform: uppercase; }")).toEqual([]);
    expect(
      monoCapsRules("/* .x { font-family: var(--font-mono); text-transform: uppercase; } */"),
    ).toEqual([]);
  });

  it("resolves relative and aliased imports of a retired module, and nothing else", () => {
    expect(
      retiredImports("features/x/Y.tsx", 'import { PrintPlate } from "../../components/pixel/PrintPlate.js";'),
    ).toEqual(["components/pixel/PrintPlate"]);
    expect(retiredImports("lib/pixel/index.ts", 'export { spriteGrid } from "./sprite.js";')).toEqual([
      "lib/pixel/sprite",
    ]);
    expect(retiredImports("a/b.ts", 'const m = await import("@/components/pixel/flock-engine");')).toEqual([
      "components/pixel/flock-engine",
    ]);
    expect(retiredImports("lib/pixel/index.ts", 'export { rng } from "./core.js";')).toEqual([]);
    expect(retiredImports("components/icons/px/a.ts", 'import x from "./px-sprite.js";')).toEqual([]);
  });

  it("matches the trading tokens and utilities, not neighbouring words", () => {
    for (const hit of ["text-trade-up", "var(--vex-alias-trade-down)", "bg-trade-down/20"]) {
      expect(TRADE_COLOUR.test(hit)).toBe(true);
    }
    for (const miss of ['data-trade="up"', "trade-upgrade", "tradeUp"]) {
      expect(TRADE_COLOUR.test(miss)).toBe(false);
    }
    expect(isTradeSource("features/appShell/lighterTrading/TradeTicket.tsx")).toBe(true);
    expect(isTradeSource("features/appShell/SessionPanel.tsx")).toBe(false);
    expect(isTradeSheet("lighter-book.css")).toBe(true);
    expect(isTradeSheet("pnl-card.css")).toBe(true);
    expect(isTradeSheet("approval.css")).toBe(false);
  });

  it("spots a V10 spread citation without citing it here", () => {
    expect(V10_DOC.test(`docs/design/${["V10", "SPREAD"].join("-")}.md section 1`)).toBe(true);
    expect(V10_DOC.test("docs/design/R3-MINIMAL.md section 1")).toBe(false);
  });
});
