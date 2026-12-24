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

/** A small value an object reference, predicate, or observation may hold. */
const scalar = z.union([z.string().max(200), z.number().finite(), z.boolean()]);
export type Scalar = z.infer<typeof scalar>;
const fieldPath = text(200).describe("Dot-separated path into the read's result, such as payment.status.");

export const CHECK_RESULTS = ["confirmed", "contradicted", "unreachable"] as const;
export type CheckResult = (typeof CHECK_RESULTS)[number];
/** Why a read produced no observation. Never the system's own error text, which may carry data. */
export const UNREACHABLE_REASONS = ["connection_failed", "timeout", "tool_error", "invalid_result"] as const;
export type UnreachableReason = (typeof UNREACHABLE_REASONS)[number];

/** The read a check makes: a read-only tool and its object-reference arguments. */
export const checkReadSchema = z.object({
  tool: text(200),
  arguments: z.record(text(100), scalar).refine((a) => Object.keys(a).length <= 10, "At most 10 arguments"),
});
/** Every named field must equal its value, compared strictly (1 is not "1"). */
export const predicateSchema = z
  .record(fieldPath, scalar)
  .refine((p) => Object.keys(p).length >= 1 && Object.keys(p).length <= 10, "Name 1 to 10 fields");
export type Predicate = z.infer<typeof predicateSchema>;
/** Observed value per predicate field; null when the field is absent or not a small scalar. */
export type Observation = Record<string, Scalar | null>;

/** Confirmed when every predicate field was observed with its expected value. */
export function evaluatePredicate(predicate: Predicate, observed: Observation): "confirmed" | "contradicted" {
  return Object.entries(predicate).every(([path, want]) => observed[path] === want) ? "confirmed" : "contradicted";
}

/** Payload schemas, keyed by event type, at their current schema version (SCHEMA_VERSIONS). */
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
    /** The call the evidence claims, as reported. Never raw arguments: they may carry sensitive data. */
    invocation: z
      .object({
        tool: text(200),
        object_ref: text(200),
        args_hash: z
          .string()
          .regex(/^[0-9a-f]{64}$/, "Lowercase SHA-256 hex, as gateways record it")
          .optional(),
      })
      .optional(),
  }),
  /** A check the hub itself performed. Only `read_back` checks at `state_verified` exist so far (ADR 0006). */
  "evidence.checked": z.object({
    evidence_id: text(20),
    level: z.enum(["state_verified"]),
    method: z.enum(["read_back"]),
    read: checkReadSchema.extend({
      /** The arguments that identify the object, from the checker configuration. Absent before version 2. */
      object_args: z.array(text(100)).min(1).max(10).optional(),
    }),
    predicate: predicateSchema,
    result: z.enum(CHECK_RESULTS),
    /** Only the fields the predicate names. Empty when unreachable. */
    observed: z.record(fieldPath, scalar.nullable()),
    unreachable_reason: z.enum(UNREACHABLE_REASONS).optional(),
    /** The system answered that the object does not exist, so every named field was observed as null. */
    object_missing: z.literal(true).optional(),
    /** When the hub received the read's result. */
    observed_at: z.iso.datetime(),
  }),
} as const;

export type EventType = keyof typeof eventDataSchemas;
export const EVENT_TYPES = Object.keys(eventDataSchemas) as EventType[];

/** Current payload schema version per event type. New events are stored at these versions. */
export const SCHEMA_VERSIONS: Record<EventType, number> = {
  "case.created": 1,
  "task.added": 1,
  "task.status_changed": 1,
  "decision.recorded": 1,
  "evidence.linked": 2,
  "evidence.checked": 2,
};

/** Upcasters turn a stored payload at version N into version N + 1. */
const upcasters: { [T in EventType]?: Record<number, (data: unknown) => unknown> } = {
  // Version 2 only added the optional `invocation`, so version 1 payloads are valid as they are.
  "evidence.linked": { 1: (data) => data },
  // Version 2 added the optional `read.object_args` and `object_missing`.
  "evidence.checked": { 1: (data) => data },
};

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

/** Brings a stored payload up to its type's current version, then validates it. */
export function parseStoredEventData<T extends EventType>(type: T, schemaVersion: number, data: unknown): EventData<T> {
  const current = SCHEMA_VERSIONS[type];
  if (!Number.isInteger(schemaVersion) || schemaVersion < 1 || schemaVersion > current) {
    throw new Error(`Unsupported schema version ${schemaVersion} for ${type}; this hub reads 1 to ${current}`);
  }
  for (let v = schemaVersion; v < current; v++) {
    const up = upcasters[type]?.[v];
    if (!up) throw new Error(`No upcaster for ${type} from schema version ${v}`);
    data = up(data);
  }
  return parseEventData(type, data);
}
