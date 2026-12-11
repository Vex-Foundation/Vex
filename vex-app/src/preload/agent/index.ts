/**
 * `agentBridge` — preload-side composer for vex-agent runtime integration.
 *
 * Imports each agent-domain bridge as a named export, builds a single
 * object that `satisfies VexAgentBridge`, and re-exports it for the
 * root composer (`preload/index.ts`) to fold into `window.vex`.
 *
 * Explicit named imports + `satisfies` keep the surface tight:
 *
 *   - the type guard catches missing namespaces (compile error if a
 *     domain is added to `VexAgentBridge` but not wired here),
 *   - a stray module-level value from any child file cannot become a
 *     bridge namespace by accident,
 *   - call-sites stay grep-friendly (no `export *` in the tree).
 */

import type { VexAgentBridge } from "../../shared/types/bridge/agent/index.js";
import { approvals } from "./approvals.js";
import { chat } from "./chat.js";
import { compaction } from "./compaction.js";
import { engine } from "./engine.js";
import { longMemory } from "./long-memory.js";
import { memory } from "./memory.js";
import { memoryInspector } from "./memory-inspector.js";
import { messages } from "./messages.js";
import { mission } from "./mission.js";
import { models } from "./models.js";
import { boardIcons } from "./board-icons.js";
import { boardLive } from "./board-live.js";
import { boardDetails } from "./board-details.js";
import { boardSparkline } from "./board-sparkline.js";
import { boardSpotlight } from "./board-spotlight.js";
import { boardChart } from "./board-chart.js";
import { images } from "./images.js";
import { alerts } from "./alerts.js";
import { askUser } from "./ask-user.js";
import { followedWallets } from "./followed-wallets.js";
import { auditLog } from "./audit-log.js";
import { portfolio } from "./portfolio.js";
import { projects } from "./projects.js";
import { runtime } from "./runtime.js";
import { sessions } from "./sessions.js";
import { poolsLaunch } from "./pools-launch.js";
import { usage } from "./usage.js";
import { wallets } from "./wallets.js";

export const agentBridge = {
  sessions,
  chat,
  messages,
  runtime,
  mission,
  approvals,
  wallets,
  models,
  usage,
  compaction,
  longMemory,
  memory,
  memoryInspector,
  portfolio,
  alerts,
  askUser,
  followedWallets,
  auditLog,
  projects,
  images,
  boardIcons,
  boardLive,
  boardDetails,
  boardSparkline,
  boardSpotlight,
  boardChart,
  poolsLaunch,
  engine,
} satisfies VexAgentBridge;
