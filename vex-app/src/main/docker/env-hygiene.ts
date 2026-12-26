/**
 * Strips managed secrets out of an environment before it is handed to a
 * spawned Docker/child process. Docker CLI/probe/compose helpers only need
 * operational vars (PATH, DOCKER_HOST, HOME, …); they must never inherit the
 * master password or vault-managed API secrets that happen to live in
 * `process.env` for the lifetime of the app.
 */

import { withoutManagedSecretEnv } from "@vex-lib/secret-keys.js";

/**
 * Returns a new env object with every `MANAGED_SECRET_ENV_KEYS` entry
 * removed (case-insensitive). Never mutates `env`, even when `env` is
 * `process.env` itself.
 */
export function withoutManagedSecrets(
  env: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  return withoutManagedSecretEnv(env);
}
