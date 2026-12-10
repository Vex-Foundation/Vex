/**
 * INFERENCE BOUNDARY GATE: OpenRouter internals stay inside the inference
 * layer.
 *
 * Every caller outside `src/vex-agent/inference/` talks to a model through the
 * `InferenceProvider` contract (`inference/types.ts`) and the neutral modules
 * beside it: the registry, session routing, the provider error signal, the
 * reasoning-effort helpers. None of them may reach into
 * `inference/openrouter.ts` or `inference/openrouter/**`. An import there ties
 * the caller to one provider's request builder, failover or error shape, and
 * that caller then silently breaks (or silently keeps routing through
 * OpenRouter) the day the user picks another provider.
 *
 * If this fails, add what the caller needs to the provider contract or to a
 * neutral module in `inference/`, do not relax the gate.
 *
 * SCOPE: production files under `src/` and `vex-app/src/`, outside
 * `src/vex-agent/inference/`. Tests are exempt: they may pin OpenRouter's own
 * behaviour directly.
 *
 * MECHANISM: scan IMPORT statements only (static, `export ... from`, bare and
 * dynamic `import("...")`), so a path named in a comment or a string never
 * false-positives. Each specifier is checked both as written and as resolved
 * (relative paths and the `@vex-agent/` alias), so neither spelling escapes.
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";

import { describe, it, expect } from "vitest";

const REPO_ROOT = resolve(__dirname, "..", "..", "..");
const SCAN_ROOTS = [resolve(REPO_ROOT, "src"), resolve(REPO_ROOT, "vex-app", "src")];
const INFERENCE_DIR = resolve(REPO_ROOT, "src", "vex-agent", "inference");
const OPENROUTER_INTERNALS = [
  resolve(INFERENCE_DIR, "openrouter"),
  resolve(INFERENCE_DIR, "openrouter.js"),
  resolve(INFERENCE_DIR, "openrouter.ts"),
];

const SOURCE_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts"];
/** Test-only trees: `__tests__`, and the app's vitest setup folders named `test`. */
const SKIPPED_DIRS = new Set(["__tests__", "node_modules", "dist", "test"]);

/** Every module specifier imported by one source file. */
function importSpecifiers(source: string): string[] {
  const specs: string[] = [];
  const staticFrom = /(?:^|\n)\s*(?:import|export)[\s\S]*?from\s*["']([^"']+)["']/g;
  const bareImport = /(?:^|\n)\s*import\s*["']([^"']+)["']/g;
  const dynamic = /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;
  for (const re of [staticFrom, bareImport, dynamic]) {
    let match: RegExpExecArray | null;
    while ((match = re.exec(source)) !== null) {
      const specifier = match[1];
      if (specifier !== undefined) specs.push(specifier);
    }
  }
  return specs;
}

function isTestFile(name: string): boolean {
  return /\.(test|spec)\.[cm]?tsx?$/.test(name) || /\.d\.ts$/.test(name);
}

function listProductionFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = resolve(dir, entry);
    if (statSync(full).isDirectory()) {
      if (!SKIPPED_DIRS.has(entry)) files.push(...listProductionFiles(full));
    } else if (SOURCE_EXTENSIONS.some((ext) => entry.endsWith(ext)) && !isTestFile(entry)) {
      files.push(full);
    }
  }
  return files;
}

function isInside(path: string, dir: string): boolean {
  const rel = relative(dir, path);
  return rel === "" || (!rel.startsWith("..") && !rel.startsWith(sep) && rel !== path);
}

/** The absolute target a specifier names, when it names a file in this repo. */
function resolveSpecifier(fromFile: string, specifier: string): string | null {
  if (specifier.startsWith(".")) return resolve(dirname(fromFile), specifier);
  if (specifier.startsWith("@vex-agent/")) {
    return resolve(REPO_ROOT, "src", "vex-agent", specifier.slice("@vex-agent/".length));
  }
  return null;
}

/** True when `specifier`, imported from `fromFile`, reaches an OpenRouter internal. */
function reachesOpenRouterInternals(fromFile: string, specifier: string): boolean {
  if (/(^|\/)inference\/openrouter(\.[cm]?[jt]s)?(\/|$)/.test(specifier)) return true;
  const target = resolveSpecifier(fromFile, specifier);
  if (target === null) return false;
  return OPENROUTER_INTERNALS.some((internal) => target === internal || isInside(target, internal));
}

describe("inference boundary gate", () => {
  it("no production file outside the inference layer imports OpenRouter internals", () => {
    const files = SCAN_ROOTS.flatMap(listProductionFiles).filter(
      (file) => !isInside(file, INFERENCE_DIR),
    );
    // Sanity: the walker found both trees, and the callers this gate protects.
    expect(files.length).toBeGreaterThan(100);
    expect(files.some((f) => f.endsWith(`${sep}engine${sep}core${sep}turn.ts`))).toBe(true);
    expect(files.some((f) => f.includes(`${sep}vex-app${sep}src${sep}`))).toBe(true);

    const offenders: string[] = [];
    for (const file of files) {
      for (const spec of importSpecifiers(readFileSync(file, "utf8"))) {
        if (reachesOpenRouterInternals(file, spec)) {
          offenders.push(`${relative(REPO_ROOT, file)} imports "${spec}"`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });

  // Detector self-tests, so a future refactor cannot silently stop catching a
  // real import.
  it("flags every spelling of an OpenRouter internal", () => {
    const from = resolve(REPO_ROOT, "src", "vex-agent", "engine", "core", "turn.ts");
    const cases = [
      'import { buildOpenRouterParams } from "@vex-agent/inference/openrouter/params.js";',
      'import type { EndpointFailoverDeps } from "@vex-agent/inference/openrouter/endpoint-failover.js";',
      'const { OpenRouterProvider } = await import("@vex-agent/inference/openrouter.js");',
      'import { OPENROUTER_ERROR_CLASSES } from "../../inference/openrouter/error-class.js";',
      'export { x } from "../../inference/openrouter/endpoint-failover/retry-policy.js";',
      'import "../../inference/openrouter.js";',
    ];
    for (const source of cases) {
      const specs = importSpecifiers(source);
      expect(specs).toHaveLength(1);
      const specifier = specs[0];
      if (specifier === undefined) throw new Error("synthetic import was not parsed");
      expect(reachesOpenRouterInternals(from, specifier)).toBe(true);
    }
  });

  it("allows the provider-neutral inference modules", () => {
    const from = resolve(REPO_ROOT, "src", "vex-agent", "engine", "core", "turn.ts");
    const allowed = [
      "@vex-agent/inference/types.js",
      "@vex-agent/inference/registry.js",
      "@vex-agent/inference/session-routing.js",
      "@vex-agent/inference/provider-error.js",
      "@vex-agent/inference/reasoning-effort.js",
      "../../inference/config.js",
      "../../../lib/openrouter-client.js",
      "@openrouter/sdk",
    ];
    for (const specifier of allowed) {
      expect(reachesOpenRouterInternals(from, specifier)).toBe(false);
    }
  });

  it("only the direct adapters import the Anthropic and Gemini SDKs", () => {
    const adapterDirs: Record<string, string> = {
      "@anthropic-ai/sdk": resolve(INFERENCE_DIR, "anthropic"),
      "@google/genai": resolve(INFERENCE_DIR, "gemini"),
    };
    const offenders: string[] = [];
    for (const file of SCAN_ROOTS.flatMap(listProductionFiles)) {
      for (const spec of importSpecifiers(readFileSync(file, "utf8"))) {
        for (const [pkg, home] of Object.entries(adapterDirs)) {
          if ((spec === pkg || spec.startsWith(`${pkg}/`)) && !isInside(file, home)) {
            offenders.push(`${relative(REPO_ROOT, file)} imports "${spec}"`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("does not count a path named only in a comment or a string", () => {
    const specs = importSpecifiers(
      [
        "// see `inference/openrouter/request-bytes.ts`",
        'const hint = "inference/openrouter/errors.ts";',
      ].join("\n"),
    );
    expect(specs).toEqual([]);
  });
});
