import { z } from "zod";

/** Task lifecycle states. Any transition between different states is allowed. */
export const TASK_STATUSES = ["todo", "in_progress", "blocked", "done", "cancelled"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export const EVIDENCE_KINDS = ["url", "git_commit", "file", "document", "note"] as const;
export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

/**
 * How much the hub trusts a piece of information.
 * "reported": asserted by a client and stored as given; nothing checked it.
 * Milestone 1 only produces "reported". "verified" is reserved for a future
 * verifier that checks evidence independently (see docs/adr/0004).
 */
export const ASSURANCE_LEVELS = ["reported"] as const;

const text = (max: number) => z.string().trim().min(1).max(max);

/** Payload schemas, keyed by event type. Every payload is schema version 1. */
export const eventDataSchemas = {
  "case.created": z.object({
    title: text(200),
    objective: text(4000),
    description: z.string().max(20000).optional(),
  }),
  "task.added": z.object({
    task_id: text(20),
    title: text(200),
    description: z.string().max(20000).optional(),
  }),
  "task.status_changed": z.object({
    task_id: text(20),
    from: z.enum(TASK_STATUSES),
    to: z.enum(TASK_STATUSES),
    note: z.string().max(4000).optional(),
  }),
  "decision.recorded": z.object({
    decision_id: text(20),
    title: text(200),
    rationale: text(20000),
    alternatives: z.array(text(2000)).max(20).optional(),
    supersedes: text(20).optional(),
  }),
  "evidence.linked": z.object({
    evidence_id: text(20),
    kind: z.enum(EVIDENCE_KINDS),
    uri: text(2000),
    title: text(200),
    summary: z.string().max(4000).optional(),
    target: z.object({
      type: z.enum(["case", "task", "decision"]),
      id: text(20).optional(),
    }),
    assurance: z.enum(ASSURANCE_LEVELS),
  }),
} as const;

export type EventType = keyof typeof eventDataSchemas;
export const EVENT_TYPES = Object.keys(eventDataSchemas) as EventType[];
export const CURRENT_SCHEMA_VERSION = 1;

export type EventData<T extends EventType> = z.infer<(typeof eventDataSchemas)[T]>;

/** An event a command wants to append, before the store assigns its envelope. */
export type NewEvent = {
  [T in EventType]: { type: T; data: EventData<T> };
}[EventType];

/** A stored event. `version` is its 1-based position in its case's log. */
export type CaseEvent = NewEvent & {
  event_id: string;
  case_id: string;
  version: number;
  schema_version: number;
  recorded_at: string;
  /** Free-text actor name supplied by the client. Not authenticated. */
  reported_actor: string | null;
};

/** Validates a payload read from storage or built by a command. */
export function parseEventData<T extends EventType>(type: T, data: unknown): EventData<T> {
  const schema = eventDataSchemas[type];
  if (!schema) throw new Error(`Unknown event type: ${String(type)}`);
  return schema.parse(data) as EventData<T>;
}
