import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  CURRENT_SCHEMA_VERSION,
  EVENT_TYPES,
  parseEventData,
  type CaseEvent,
  type EventType,
  type NewEvent,
} from "../domain/events.js";
import { ConflictError, type EventStore } from "../domain/hub.js";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS events (
  seq            INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id       TEXT    NOT NULL UNIQUE,
  case_id        TEXT    NOT NULL,
  version        INTEGER NOT NULL CHECK (version >= 1),
  type           TEXT    NOT NULL,
  schema_version INTEGER NOT NULL,
  recorded_at    TEXT    NOT NULL,
  reported_actor TEXT,
  data           TEXT    NOT NULL CHECK (json_valid(data)),
  UNIQUE (case_id, version)
);
-- Guards against accidental edits through this store. Anyone with file
-- access can still drop these triggers; this is not tamper resistance.
CREATE TRIGGER IF NOT EXISTS events_no_update BEFORE UPDATE ON events
BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;
CREATE TRIGGER IF NOT EXISTS events_no_delete BEFORE DELETE ON events
BEGIN SELECT RAISE(ABORT, 'events are append-only'); END;
`;

interface Row {
  event_id: string;
  case_id: string;
  version: number;
  type: string;
  schema_version: number;
  recorded_at: string;
  reported_actor: string | null;
  data: string;
}

/**
 * Event store in one SQLite file. Several processes (one per MCP client
 * session) may share the file: WAL mode allows concurrent readers, and the
 * UNIQUE (case_id, version) constraint rejects a second writer at the same version.
 */
export class SqliteEventStore implements EventStore {
  private readonly db: DatabaseSync;

  constructor(path: string) {
    // Directories the hub creates are private to the user; existing ones keep their mode.
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;");
    this.db.exec(SCHEMA);
  }

  close(): void {
    this.db.close();
  }

  readCase(caseId: string, range: { from?: number; to?: number } = {}): CaseEvent[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM events WHERE case_id = ? AND version >= ? AND version <= ? ORDER BY version`,
      )
      .all(caseId, range.from ?? 1, range.to ?? Number.MAX_SAFE_INTEGER) as unknown as Row[];
    return rows.map(toEvent);
  }

  listCaseIds(): string[] {
    const rows = this.db
      .prepare(`SELECT case_id FROM events WHERE version = 1 ORDER BY seq`)
      .all() as unknown as { case_id: string }[];
    return rows.map((r) => r.case_id);
  }

  append(
    caseId: string,
    expectedVersion: number,
    events: NewEvent[],
    reportedActor: string | null,
  ): CaseEvent[] {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const last = this.db
        .prepare(`SELECT version, recorded_at FROM events WHERE case_id = ? ORDER BY version DESC LIMIT 1`)
        .get(caseId) as { version: number; recorded_at: string } | undefined;
      const current = last?.version ?? 0;
      if (current !== expectedVersion) {
        throw new ConflictError(`Case ${caseId} is at version ${current}, not ${expectedVersion}`);
      }
      // Keep recorded_at non-decreasing within a case even if the clock steps back.
      const now = new Date().toISOString();
      const recordedAt = last && last.recorded_at > now ? last.recorded_at : now;
      const insert = this.db.prepare(
        `INSERT INTO events (event_id, case_id, version, type, schema_version, recorded_at, reported_actor, data)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const stored = events.map((e, i): CaseEvent => {
        const event = {
          ...e,
          event_id: randomUUID(),
          case_id: caseId,
          version: current + i + 1,
          schema_version: CURRENT_SCHEMA_VERSION,
          recorded_at: recordedAt,
          reported_actor: reportedActor,
        } as CaseEvent;
        insert.run(
          event.event_id,
          caseId,
          event.version,
          event.type,
          event.schema_version,
          event.recorded_at,
          reportedActor,
          JSON.stringify(event.data),
        );
        return event;
      });
      this.db.exec("COMMIT");
      return stored;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }
}

function toEvent(row: Row): CaseEvent {
  if (!EVENT_TYPES.includes(row.type as EventType)) {
    throw new Error(`Unknown event type ${row.type} in case ${row.case_id}`);
  }
  if (row.schema_version !== CURRENT_SCHEMA_VERSION) {
    throw new Error(`Unsupported schema version ${row.schema_version} for ${row.type}`);
  }
  const type = row.type as EventType;
  return {
    event_id: row.event_id,
    case_id: row.case_id,
    version: row.version,
    type,
    schema_version: row.schema_version,
    recorded_at: row.recorded_at,
    reported_actor: row.reported_actor,
    data: parseEventData(type, JSON.parse(row.data)),
  } as CaseEvent;
}
