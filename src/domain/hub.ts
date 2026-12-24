import { randomUUID } from "node:crypto";
import {
  checkReadSchema,
  evaluatePredicate,
  parseEventData,
  predicateSchema,
  SCHEMA_VERSIONS,
  type CaseEvent,
  type EventData,
  type EvidenceKind,
  type NewEvent,
  type Observation,
  type Predicate,
  type Scalar,
  type TaskStatus,
  type UnreachableReason,
} from "./events.js";
import { applyEvent, findTask, InvariantError, replay, type CaseState, type Evidence } from "./state.js";

export type ReadOutcome = { ok: true; value: unknown } | { ok: false; reason: UnreachableReason | "not_found" };

/**
 * Port for reading an object from its system of record through a read-only
 * connection. Both methods throw HubError to refuse a read, such as when no
 * connection is configured or the tool is not allowed.
 */
export interface EvidenceReader {
  /** The tool's arguments that together identify the object it reads. */
  objectArgs(tool: string): string[];
  /** Resolves with the result or why there is none. `not_found` means the system said the object does not exist. */
  read(tool: string, args: Record<string, Scalar>): Promise<ReadOutcome>;
}

/** Storage port. The domain depends on this, never on a concrete database. */
export interface EventStore {
  /** Events of one case in version order, optionally limited to a version range. */
  readCase(caseId: string, range?: { from?: number; to?: number }): CaseEvent[];
  listCaseIds(): string[];
  /**
   * Appends events atomically after `expectedVersion`.
   * Throws ConflictError when the case has moved past that version.
   */
  append(
    caseId: string,
    expectedVersion: number,
    events: NewEvent[],
    reportedActor: string | null,
  ): CaseEvent[];
}

/** Base class for errors a client caused and can correct. */
export class HubError extends Error {
  override name = "HubError";
}

export class NotFoundError extends HubError {
  override name = "NotFoundError";
}

/** Another writer appended to the case first. Re-read the case and retry. */
export class ConflictError extends HubError {
  override name = "ConflictError";
}

export interface WriteOptions {
  /** Free-text actor name. Stored as reported; never authenticated. */
  actor?: string;
  /** Fail with ConflictError unless the case is at exactly this version. */
  expected_version?: number;
}

export interface CaseSummary {
  case_id: string;
  title: string;
  objective: string;
  version: number;
  updated_at: string;
  task_counts: Partial<Record<TaskStatus, number>>;
  active_decisions: number;
}

export interface AsOf {
  /** Reconstruct the case as it was after this version. */
  version?: number;
  /** Reconstruct the case from events recorded at or before this ISO-8601 time. */
  time?: string;
}

const MAX_ATTEMPTS = 3;

/**
 * Domain commands and queries. Commands validate against the current state,
 * then append events; state itself is never stored, only derived by replay.
 * Nothing here knows about MCP.
 */
export class Hub {
  constructor(
    private readonly store: EventStore,
    private readonly reader?: EvidenceReader,
  ) {}

  listCases(): CaseSummary[] {
    return this.store.listCaseIds().map((id) => {
      const s = this.getCase(id);
      const task_counts: Partial<Record<TaskStatus, number>> = {};
      for (const t of s.tasks) task_counts[t.status] = (task_counts[t.status] ?? 0) + 1;
      return {
        case_id: s.case_id,
        title: s.title,
        objective: s.objective,
        version: s.version,
        updated_at: s.updated_at,
        task_counts,
        active_decisions: s.decisions.filter((d) => d.status === "active").length,
      };
    });
  }

  /** Current state, or historical state when `asOf` is given. */
  getCase(caseId: string, asOf: AsOf = {}): CaseState {
    if (asOf.version !== undefined && asOf.time !== undefined) {
      throw new HubError("Pass either a version or a time, not both");
    }
    let events = this.store.readCase(caseId, { to: asOf.version });
    if (asOf.time !== undefined) {
      const t = Date.parse(asOf.time);
      if (Number.isNaN(t)) throw new HubError(`Invalid time: ${asOf.time}`);
      events = events.filter((e) => Date.parse(e.recorded_at) <= t);
    }
    const state = replay(events);
    if (!state) {
      const existsLater = this.store.readCase(caseId, { to: 1 }).length > 0;
      throw new NotFoundError(
        existsLater ? `Case ${caseId} did not exist at that point` : `Case ${caseId} not found`,
      );
    }
    if (asOf.version !== undefined && asOf.version > state.version) {
      throw new HubError(`Case ${caseId} is at version ${state.version}; version ${asOf.version} does not exist yet`);
    }
    return state;
  }

  getHistory(caseId: string, range: { from?: number; to?: number } = {}): CaseEvent[] {
    const events = this.store.readCase(caseId, range);
    if (events.length === 0 && this.store.readCase(caseId, { to: 1 }).length === 0) {
      throw new NotFoundError(`Case ${caseId} not found`);
    }
    return events;
  }

  createCase(
    input: { title: string; objective: string; description?: string },
    opts: WriteOptions = {},
  ): CaseState {
    const caseId = randomUUID();
    const data = parseEventData("case.created", input);
    this.store.append(caseId, 0, [{ type: "case.created", data }], opts.actor ?? null);
    return this.getCase(caseId);
  }

  addTask(
    caseId: string,
    input: { title: string; description?: string },
    opts: WriteOptions = {},
  ): { case: CaseState; task_id: string } {
    let taskId = "";
    const state = this.write(caseId, opts, (s) => {
      taskId = nextId("T", s.tasks.map((t) => t.task_id));
      return [{ type: "task.added", data: parseEventData("task.added", { task_id: taskId, ...input }) }];
    });
    return { case: state, task_id: taskId };
  }

  setTaskStatus(
    caseId: string,
    input: { task_id: string; status: TaskStatus; note?: string },
    opts: WriteOptions = {},
  ): CaseState {
    return this.write(caseId, opts, (s) => {
      const task = findTask(s, input.task_id);
      if (!task) throw new NotFoundError(`Task ${input.task_id} not found in case ${caseId}`);
      const data = parseEventData("task.status_changed", {
        task_id: input.task_id,
        from: task.status,
        to: input.status,
        note: input.note,
      });
      return [{ type: "task.status_changed", data }];
    });
  }

  recordDecision(
    caseId: string,
    input: { title: string; rationale: string; alternatives?: string[]; supersedes?: string },
    opts: WriteOptions = {},
  ): { case: CaseState; decision_id: string } {
    let decisionId = "";
    const state = this.write(caseId, opts, (s) => {
      decisionId = nextId("D", s.decisions.map((d) => d.decision_id));
      const data = parseEventData("decision.recorded", { decision_id: decisionId, ...input });
      return [{ type: "decision.recorded", data }];
    });
    return { case: state, decision_id: decisionId };
  }

  linkEvidence(
    caseId: string,
    input: {
      kind: EvidenceKind;
      uri: string;
      title: string;
      summary?: string;
      target_type: "case" | "task" | "decision";
      target_id?: string;
      invocation?: { tool: string; object_ref: string; args_hash?: string };
    },
    opts: WriteOptions = {},
  ): { case: CaseState; evidence_id: string } {
    let evidenceId = "";
    const state = this.write(caseId, opts, (s) => {
      const { target_type, target_id, ...rest } = input;
      evidenceId = nextId("E", s.evidence.map((e) => e.evidence_id));
      const data = parseEventData("evidence.linked", {
        evidence_id: evidenceId,
        ...rest,
        target: target_id === undefined ? { type: target_type } : { type: target_type, id: target_id },
        assurance: "reported",
      });
      return [{ type: "evidence.linked", data }];
    });
    return { case: state, evidence_id: evidenceId };
  }

  /**
   * Reads an object back through the configured read-only connection, compares
   * the fields the predicate names, and records the result as a check the hub
   * performed. Keeps only the named fields of what it read.
   */
  async checkEvidence(
    caseId: string,
    input: { evidence_id: string; read: { tool: string; arguments: Record<string, Scalar> }; predicate: Predicate },
    opts: WriteOptions = {},
  ): Promise<{ case: CaseState; evidence: Evidence }> {
    const { tool, arguments: args } = checkReadSchema.parse(input.read);
    const predicate = predicateSchema.parse(input.predicate);
    const current = this.getCase(caseId);
    if (!current.evidence.some((e) => e.evidence_id === input.evidence_id)) {
      throw new NotFoundError(`Evidence ${input.evidence_id} not found in case ${caseId}`);
    }
    if (!this.reader) throw new HubError("No read-only checker connection is configured; nothing was checked");
    const read = { tool, arguments: args, object_args: this.reader.objectArgs(tool) };
    const base = { evidence_id: input.evidence_id, level: "state_verified", method: "read_back", read, predicate } as const;
    // Refuse a check the reducer would reject, such as a read of another object, before reading anything.
    check(current, [
      {
        type: "evidence.checked",
        data: { ...base, result: "unreachable", observed: {}, unreachable_reason: "connection_failed", observed_at: new Date().toISOString() },
      },
    ]);
    const outcome = await this.reader.read(tool, args);
    const observed_at = new Date().toISOString();
    let data: EventData<"evidence.checked">;
    if (outcome.ok) {
      const observed: Observation = {};
      for (const path of Object.keys(predicate)) observed[path] = pick(outcome.value, path);
      data = { ...base, result: evaluatePredicate(predicate, observed), observed, observed_at };
    } else if (outcome.reason === "not_found") {
      const observed: Observation = Object.fromEntries(Object.keys(predicate).map((path) => [path, null]));
      data = { ...base, result: "contradicted", observed, object_missing: true, observed_at };
    } else {
      data = { ...base, result: "unreachable", observed: {}, unreachable_reason: outcome.reason, observed_at };
    }
    const state = this.write(caseId, opts, () => [
      { type: "evidence.checked", data: parseEventData("evidence.checked", data) },
    ]);
    return { case: state, evidence: state.evidence.find((e) => e.evidence_id === input.evidence_id)! };
  }

  /**
   * Reads the case, builds events from it, checks them with the same reducer
   * that replays the log, and appends them at that version. Without `expected_version`, a concurrent write causes a re-read and
   * re-validation, up to MAX_ATTEMPTS. With it, the conflict goes to the caller.
   */
  private write(
    caseId: string,
    opts: WriteOptions,
    decide: (state: CaseState) => NewEvent[],
  ): CaseState {
    for (let attempt = 1; ; attempt++) {
      const state = this.getCase(caseId);
      if (opts.expected_version !== undefined && state.version !== opts.expected_version) {
        throw new ConflictError(
          `Case ${caseId} is at version ${state.version}, not ${opts.expected_version}`,
        );
      }
      const events = decide(state);
      check(state, events);
      try {
        this.store.append(caseId, state.version, events, opts.actor ?? null);
        return this.getCase(caseId);
      } catch (err) {
        const retry = err instanceof ConflictError && opts.expected_version === undefined;
        if (!retry) throw err;
        if (attempt >= MAX_ATTEMPTS) {
          throw new ConflictError(
            `Case ${caseId} kept changing under concurrent writes; gave up after ${MAX_ATTEMPTS} attempts. ` +
              `Nothing was written. Retry the call.`,
          );
        }
      }
    }
  }
}

/** Next per-case identifier, such as T3 after T1 and T2. */
function nextId(prefix: string, existing: string[]): string {
  return `${prefix}${existing.length + 1}`;
}

/** The value at a dot-separated path if it is a small scalar, otherwise null. */
function pick(value: unknown, path: string): Scalar | null {
  let v = value;
  for (const key of path.split(".")) {
    if (v === null || typeof v !== "object" || !Object.hasOwn(v, key)) return null;
    v = (v as Record<string, unknown>)[key];
  }
  if (typeof v === "string") return v.length <= 200 ? v : null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  return typeof v === "boolean" ? v : null;
}

/** Folds provisional events into the state so commands obey the reducer's invariants. */
function check(state: CaseState, events: NewEvent[]): void {
  try {
    events.reduce(
      (s, e, i) =>
        applyEvent(s, {
          ...e,
          event_id: "provisional",
          case_id: state.case_id,
          version: state.version + i + 1,
          schema_version: SCHEMA_VERSIONS[e.type],
          recorded_at: s.updated_at,
          reported_actor: null,
        } as CaseEvent),
      state,
    );
  } catch (err) {
    if (err instanceof InvariantError) throw new HubError(err.message);
    throw err;
  }
}
