/**
 * What "Send to VEX Cloud" reads of memories, chats and missions.
 *
 * Read only, and only the words that may be sent: no tool call or result, no
 * limit, permission or wallet of a mission. Chats and missions are the app's
 * own and not deleted. With `ids` the same rows are read again by id.
 */

import { ok, type Result, type VexError } from "@shared/ipc/result.js";
import { VEX_APP_SESSION_SCOPE } from "@shared/schemas/sessions.js";
import { dbError, withClient } from "./sessions/connection.js";
import { ACTIVE_OR_PAUSED_MISSION_RUN_STATUSES } from "./sessions/mappers.js";

export interface MemoryRow {
  readonly id: number;
  readonly title: string;
  readonly summary: string;
  readonly active: boolean;
}

export interface ChatRow {
  readonly id: string;
  readonly title: string | null;
  readonly startedAt: string;
  readonly hasSummary: boolean;
  /** Something the user or VEX wrote, beside tool work. */
  readonly hasText: boolean;
}

export interface MissionRow {
  readonly id: string;
  readonly title: string | null;
  readonly goal: string | null;
  readonly running: boolean;
}

/** How many of each are listed. */
export const LISTED = { memories: 300, inactiveMemories: 20, chats: 100, missions: 50 } as const;

/** Words the user or VEX wrote: the reader's own rule for a plain message, in SQL. */
const WRITTEN = `role IN ('user', 'assistant')
  AND COALESCE(message_type, 'chat') IN ('chat', 'mission_setup', 'operator_interrupt', 'chat_stopped')
  AND CASE WHEN jsonb_typeof(tool_calls) = 'array' THEN jsonb_array_length(tool_calls) ELSE 0 END = 0
  AND btrim(content) <> ''`;

async function rows<T extends object>(what: string, sql: string, params: unknown[]): Promise<Result<T[], VexError>> {
  return withClient(async (client) => {
    try {
      return ok((await client.query<T>(sql, params)).rows);
    } catch (cause) {
      return dbError(`cloud-send ${what} query failed`, cause);
    }
  });
}

/** Memories in use, newest first, then a few that are not. */
export function readMemories(ids?: readonly string[]): Promise<Result<MemoryRow[], VexError>> {
  return rows<MemoryRow>(
    "memories",
    `WITH entries AS (
       SELECT id, title, summary, updated_at,
              (status = 'active' AND (pinned OR valid_until IS NULL OR valid_until > now())) AS active
         FROM knowledge_entries
        WHERE $1::text[] IS NULL OR id::text = ANY($1::text[])
     ), ranked AS (
       SELECT *, ROW_NUMBER() OVER (PARTITION BY active ORDER BY updated_at DESC, id DESC) AS place FROM entries
     )
     SELECT id, title, summary, active FROM ranked
      WHERE place <= CASE WHEN active THEN $2::int ELSE $3::int END
      ORDER BY active DESC, place`,
    [ids ?? null, LISTED.memories + 1, ids ? LISTED.memories : LISTED.inactiveMemories],
  );
}

export function readChats(ids?: readonly string[]): Promise<Result<ChatRow[], VexError>> {
  return rows<ChatRow>(
    "chats",
    `SELECT s.id, s.title,
            to_char(s.started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS "startedAt",
            COALESCE(btrim(s.summary), '') <> '' AS "hasSummary",
            (EXISTS (SELECT 1 FROM messages WHERE session_id = s.id AND ${WRITTEN})
              OR EXISTS (SELECT 1 FROM messages_archive
                          WHERE session_id = s.id AND rewind_checkpoint_id IS NULL AND ${WRITTEN})) AS "hasText"
       FROM sessions s
      WHERE s.scope = $1 AND s.deleted_at IS NULL AND s.mode <> 'mission'
        AND ($2::text[] IS NULL OR s.id = ANY($2::text[]))
      ORDER BY s.started_at DESC, s.id
      LIMIT $3`,
    [VEX_APP_SESSION_SCOPE, ids ?? null, LISTED.chats + 1],
  );
}

export function readMissions(ids?: readonly string[]): Promise<Result<MissionRow[], VexError>> {
  return rows<MissionRow>(
    "missions",
    `SELECT m.id, m.title, m.goal,
            EXISTS (SELECT 1 FROM mission_runs r
                     WHERE r.mission_id = m.id AND r.status = ANY($3::text[])) AS running
       FROM missions m
       JOIN sessions s ON s.id = m.root_session_id
      WHERE s.scope = $1 AND s.deleted_at IS NULL AND btrim(COALESCE(m.goal, '')) <> ''
        AND ($2::text[] IS NULL OR m.id = ANY($2::text[]))
      ORDER BY m.updated_at DESC, m.id
      LIMIT $4`,
    [VEX_APP_SESSION_SCOPE, ids ?? null, ACTIVE_OR_PAUSED_MISSION_RUN_STATUSES, LISTED.missions + 1],
  );
}

/** The summary kept when a chat was shortened; `undefined` when there is no such chat. */
export async function readStoredSummary(sessionId: string): Promise<Result<string | null | undefined, VexError>> {
  const read = await rows<{ summary: string | null }>(
    "summary",
    `SELECT summary FROM sessions WHERE id = $1 AND scope = $2 AND deleted_at IS NULL AND mode <> 'mission'`,
    [sessionId, VEX_APP_SESSION_SCOPE],
  );
  return read.ok ? ok(read.data[0] === undefined ? undefined : read.data[0].summary) : read;
}

export interface WrittenMessage {
  readonly role: "user" | "assistant";
  readonly content: string;
}

/** The newest words of a chat, newest first: each at most `chars` long, no tool work. */
export function readWrittenMessages(sessionId: string, limit: number, chars: number): Promise<Result<WrittenMessage[], VexError>> {
  return rows<WrittenMessage>(
    "messages",
    `SELECT role, left(content, $3) AS content FROM (
       SELECT id, role, content, created_at FROM messages_archive
        WHERE session_id = $1 AND rewind_checkpoint_id IS NULL AND ${WRITTEN}
       UNION ALL
       SELECT id, role, content, created_at FROM messages m
        WHERE session_id = $1 AND ${WRITTEN}
          AND NOT EXISTS (SELECT 1 FROM messages_archive a
                           WHERE a.id = m.id AND a.session_id = m.session_id AND a.rewind_checkpoint_id IS NULL)
     ) words
     ORDER BY created_at DESC, id DESC
     LIMIT $2`,
    [sessionId, limit, chars],
  );
}
