export const MASTER_PASSWORD_ENV_KEY = "VEX_KEYSTORE_PASSWORD" as const;

export const VAULT_SECRET_KEYS = [
  "OPENROUTER_API_KEY",
  "JUPITER_API_KEY",
  "TAVILY_API_KEY",
  "RETTIWT_API_KEY",
  // OPTIONAL. Relay bridging works fully without it; a key only raises Relay's
  // rate limits. Deliberately NOT a `requiresEnv` on any relay manifest - that
  // would hide the bridge tools from every keyless user.
  "RELAY_API_KEY",
  // Vex Cloud session bearer (opaque, issued by `/v1/auth/verify`). Mirrored
  // into the engine's env on unlock like the OpenRouter key, so the engine's
  // Vex Cloud client reads it the same way, and scrubbed on relock with every
  // other managed key. Never in a URL, a log, or a renderer payload.
  "VEX_CLOUD_SESSION_TOKEN",
  // OpenAI-compatible model keys, ONE PER PRESET (see
  // `OPENAI_COMPATIBLE_KEY_ENV` below). A key is stored under the preset it was
  // verified against, so switching presets never sends one vendor's key to
  // another vendor's endpoint, and a Custom address never inherits a hosted
  // vendor's key. Mirrored and scrubbed like the OpenRouter key.
  "OPENAI_API_KEY",
  "DEEPSEEK_API_KEY",
  "GROQ_API_KEY",
  "MISTRAL_API_KEY",
  "XAI_API_KEY",
  "OLLAMA_API_KEY",
  "LMSTUDIO_API_KEY",
  "CUSTOM_MODEL_API_KEY",
  // Direct-adapter model keys (see `NATIVE_PROVIDER_KEY_ENV` below): a Claude
  // key from Anthropic and a Gemini key from Google AI Studio, each in its own
  // slot so neither is ever sent to the other vendor. Mirrored and scrubbed
  // like the rest. The engine passes them to the SDKs explicitly; it never
  // lets an SDK read them from the environment on its own.
  "ANTHROPIC_API_KEY",
  "GEMINI_API_KEY",
  // The user's own model keys as ONE JSON entry (Settings > Models): every
  // saved key with its provider, address, model and verified state, which one
  // is the default, and whether Fallback to Vex Inference is on. Parsed by
  // `vex-agent/inference/own-keys.ts`, written only by the app's own-keys
  // store. The default key is ALSO kept in its own slot above, so everything
  // that reads one provider keeps working. Mirrored and scrubbed like the rest.
  "OWN_MODEL_KEYS",
  // Polymarket integration removed (Agent Scan §4.6): the 4 POLYMARKET_* keys
  // were dropped from this registry deliberately. Any already-vaulted values
  // are NOT migrated or purged here - the vault's `extraSecrets` retention
  // path (local-secret-vault/crypto.ts) leaves them inert on disk forever,
  // never mirrored to process.env again. A future consent-gated purge is a
  // separate follow-up; never print or re-derive these values.
  //
  // LIGHTER_CORE_READ_ONLY_AUTH_TOKEN / LIGHTER_RHC_READ_ONLY_AUTH_TOKEN
  // removed: the standalone-token bypass let a stale pasted token silently
  // block withdrawal/order-read auth that would otherwise derive correctly
  // from the actually-registered trading credential via the local signer.
  // Same non-migration policy as Polymarket above - any already-vaulted
  // value goes inert, never purged or mirrored to process.env again.
] as const;

export type VaultSecretKey = (typeof VAULT_SECRET_KEYS)[number];

/**
 * The vault key each OpenAI-compatible preset reads its model key from,
 * keyed by preset id (`vex-agent/inference/openai-compatible/presets.ts`).
 * Shared here so the engine and the app's provider writer agree on one name.
 */
export const OPENAI_COMPATIBLE_KEY_ENV = {
  openai: "OPENAI_API_KEY",
  deepseek: "DEEPSEEK_API_KEY",
  groq: "GROQ_API_KEY",
  mistral: "MISTRAL_API_KEY",
  xai: "XAI_API_KEY",
  ollama: "OLLAMA_API_KEY",
  lmstudio: "LMSTUDIO_API_KEY",
  custom: "CUSTOM_MODEL_API_KEY",
} as const satisfies Readonly<Record<string, VaultSecretKey>>;

/**
 * The vault key each direct adapter reads its model key from, keyed by the
 * engine backend (`vex-agent/inference/config.ts` `ProviderType`).
 */
export const NATIVE_PROVIDER_KEY_ENV = {
  anthropic: "ANTHROPIC_API_KEY",
  gemini: "GEMINI_API_KEY",
} as const satisfies Readonly<Record<string, VaultSecretKey>>;

/**
 * Former vault-backed environment names that must remain scrubbed forever.
 *
 * They are deliberately excluded from `VAULT_SECRET_KEYS`, so unlocking the
 * vault never injects them into `process.env`. Keeping them in the managed-env
 * set still removes legacy plaintext values from dotenv files, clears any
 * inherited runtime values on relock, and prevents child processes from
 * receiving them.
 */
export const RETIRED_SECRET_ENV_KEYS = [
  "LIGHTER_CORE_READ_ONLY_AUTH_TOKEN",
  "LIGHTER_RHC_READ_ONLY_AUTH_TOKEN",
] as const;

export const MANAGED_SECRET_ENV_KEYS = [
  MASTER_PASSWORD_ENV_KEY,
  ...VAULT_SECRET_KEYS,
  ...RETIRED_SECRET_ENV_KEYS,
] as const;

export function isVaultSecretKey(key: string): key is VaultSecretKey {
  return (VAULT_SECRET_KEYS as readonly string[]).includes(key);
}

export function isManagedSecretEnvKey(key: string): boolean {
  return (MANAGED_SECRET_ENV_KEYS as readonly string[]).includes(key);
}

// Windows env var names are case-insensitive and preserve first-set casing, so
// a mixed-case duplicate of a managed key must be matched too.
const MANAGED_SECRET_ENV_KEYS_LOWER: ReadonlySet<string> = new Set(
  MANAGED_SECRET_ENV_KEYS.map((key) => key.toLowerCase()),
);

/**
 * A copy of `env` without any `MANAGED_SECRET_ENV_KEYS` entry, in any casing.
 *
 * For every child process that has no business holding the user's saved keys:
 * they sit on main's `process.env` for as long as the vault is unlocked, and a
 * child inherits whatever it is handed. Never mutates `env`, even when it is
 * `process.env` itself, because the engine still reads its keys from there.
 */
export function withoutManagedSecretEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const stripped: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (MANAGED_SECRET_ENV_KEYS_LOWER.has(key.toLowerCase())) continue;
    stripped[key] = value;
  }
  return stripped;
}
