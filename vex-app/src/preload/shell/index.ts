/**
 * `shellBridge` — preload-side composer for vex-app desktop integration.
 *
 * Imports each shell-domain bridge as a named export, builds a single
 * object that `satisfies VexShellBridge`, and re-exports it for the
 * root composer (`preload/index.ts`) to fold into `window.vex`.
 *
 * Explicit named imports + `satisfies` keep the surface tight:
 *
 *   - the type guard catches missing namespaces (compile error if a
 *     domain is added to `VexShellBridge` but not wired here),
 *   - a stray module-level value from any child file cannot become a
 *     bridge namespace by accident,
 *   - call-sites stay grep-friendly (no `export *` in the tree).
 */

import type { VexShellBridge } from "../../shared/types/bridge/shell/index.js";
import { capabilities } from "./capabilities.js";
import { database } from "./database.js";
import { files } from "./files.js";
import { market } from "./market.js";
import { lighterTrading } from "./lighter-trading.js";
import { studio } from "./studio.js";
import { onboarding } from "./onboarding.js";
import { search } from "./search.js";
import { secrets } from "./secrets.js";
import { biometricUnlock } from "./biometric-unlock.js";
import { vaultRecovery } from "./vault-recovery.js";
import { settings } from "./settings.js";
import { shellBackdrop } from "./shell-backdrop.js";
import { pictures } from "./pictures.js";
import { support } from "./support.js";
import { system } from "./system.js";
import { terminal } from "./terminal.js";
import { terminalInput } from "./terminal-input.js";
import { terminalLinks } from "./terminal-links.js";
import { telemetry } from "./telemetry.js";
import { updater } from "./updater.js";
import { wallet } from "./wallet.js";
import { vexCloud } from "./vex-cloud.js";
import { cloudLink } from "./cloud-link.js";
import { cloudSend } from "./cloud-send.js";

export const shellBridge = {
  capabilities,
  system,
  database,
  secrets,
  biometricUnlock,
  vaultRecovery,
  wallet,
  onboarding,
  settings,
  shellBackdrop,
  pictures,
  telemetry,
  support,
  updater,
  market,
  lighterTrading,
  studio,
  terminal,
  terminalLinks,
  terminalInput,
  files,
  search,
  vexCloud,
  cloudLink,
  cloudSend,
} satisfies VexShellBridge;
