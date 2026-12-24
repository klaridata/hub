import { evaluatePredicate, type CaseEvent, type EventData, type TaskStatus } from "./events.js";

export interface Task {
  task_id: string;
  title: string;
  description?: string;
  status: TaskStatus;
  /** Note given with the latest status update, such as why the task is blocked. */
  status_note?: string;
  /** Set while the task is done and any of its evidence was last observed contradicted. */
  contradicted_evidence?: string[];
  created_at: string;
  updated_at: string;
}

export interface Decision {
  decision_id: string;
  title: string;
  rationale: string;
  alternatives: string[];
  supersedes?: string;
  superseded_by?: string;
  status: "active" | "superseded";
  recorded_at: string;
}

/** A check the hub performed, as shown on its evidence. `checked_at` is when it was recorded. */
export type EvidenceCheck = Omit<EventData<"evidence.checked">, "evidence_id"> & { checked_at: string };

export type Evidence = EventData<"evidence.linked"> & {
  linked_at: string;
  /** The most recent check; earlier ones stay in the history. */
  latest_check?: EvidenceCheck;
  /** Result of the most recent check that reached the system. An unreachable read leaves it unchanged. */
  observed_result?: "confirmed" | "contradicted";
};

export interface CaseState {
  case_id: string;
  title: string;
  objective: string;
  description?: string;
  created_at: string;
  updated_at: string;
  /** Version of the last event folded into this state. */
  version: number;
  tasks: Task[];
  decisions: Decision[];
  evidence: Evidence[];
}

/** Raised when an event cannot apply to the state it follows. */
export class InvariantError extends Error {
  override name = "InvariantError";
}

/**
 * Folds one event into a case state. Pure and deterministic: the result
 * depends only on the inputs, never on the clock or random values, so
 * replaying the same events always yields the same state.
 */
export function applyEvent(state: CaseState | undefined, event: CaseEvent): CaseState {
  const expected = (state?.version ?? 0) + 1;
  if (event.version !== expected) {
    throw new InvariantError(`Event version ${event.version} does not follow ${expected - 1}`);
  }
  if (event.type === "case.created") {
    if (state) throw new InvariantError(`Case ${event.case_id} already exists`);
    return {
      case_id: event.case_id,
      title: event.data.title,
      objective: event.data.objective,
      ...(event.data.description !== undefined && { description: event.data.description }),
      created_at: event.recorded_at,
      updated_at: event.recorded_at,
      version: event.version,
      tasks: [],
      decisions: [],
      evidence: [],
    };
  }
  if (!state) throw new InvariantError(`Case ${event.case_id} does not exist`);
  const at = event.recorded_at;
  const next: CaseState = { ...state, version: event.version, updated_at: at };

  switch (event.type) {
    case "task.added": {
      const { task_id, title, description } = event.data;
      if (findTask(state, task_id)) throw new InvariantError(`Task ${task_id} already exists`);
      const task: Task = { task_id, title, status: "todo", created_at: at, updated_at: at };
      if (description !== undefined) task.description = description;
      next.tasks = [...state.tasks, task];
      return next;
    }
    case "task.status_changed": {
      const { task_id, from, to, note } = event.data;
      const task = findTask(state, task_id);
      if (!task) throw new InvariantError(`Task ${task_id} does not exist`);
      if (task.status !== from) {
        throw new InvariantError(`Task ${task_id} is ${task.status}, not ${from}`);
      }
      if (from === to && note === undefined) {
        throw new InvariantError(`Task ${task_id} is already ${to}; add a note to record progress without changing it`);
      }
      next.tasks = state.tasks.map((t) => {
        if (t.task_id !== task_id) return t;
        const { status_note: _previous, ...rest } = t;
        return { ...rest, status: to, ...(note !== undefined && { status_note: note }), updated_at: at };
      });
      next.tasks = flagContradictions(next.tasks, state.evidence);
      return next;
    }
    case "decision.recorded": {
      const d = event.data;
      if (findDecision(state, d.decision_id)) {
        throw new InvariantError(`Decision ${d.decision_id} already exists`);
      }
      let decisions = state.decisions;
      if (d.supersedes !== undefined) {
        const old = findDecision(state, d.supersedes);
        if (!old) throw new InvariantError(`Decision ${d.supersedes} does not exist`);
        if (old.status === "superseded") {
          throw new InvariantError(`Decision ${d.supersedes} is already superseded`);
        }
        decisions = decisions.map((x) =>
          x.decision_id === d.supersedes
            ? { ...x, status: "superseded" as const, superseded_by: d.decision_id }
            : x,
        );
      }
      const decision: Decision = {
        decision_id: d.decision_id,
        title: d.title,
        rationale: d.rationale,
        alternatives: d.alternatives ?? [],
        status: "active",
        recorded_at: at,
      };
      if (d.supersedes !== undefined) decision.supersedes = d.supersedes;
      next.decisions = [...decisions, decision];
      return next;
    }
    case "evidence.linked": {
      const e = event.data;
      if (state.evidence.some((x) => x.evidence_id === e.evidence_id)) {
        throw new InvariantError(`Evidence ${e.evidence_id} already exists`);
      }
      const { type, id } = e.target;
      if (type === "case" ? id !== undefined : id === undefined) {
        throw new InvariantError(`Evidence target ${type} ${type === "case" ? "takes no" : "needs an"} id`);
      }
      if (type === "task" && !findTask(state, id!)) {
        throw new InvariantError(`Task ${id} does not exist`);
      }
      if (type === "decision" && !findDecision(state, id!)) {
        throw new InvariantError(`Decision ${id} does not exist`);
      }
      next.evidence = [...state.evidence, { ...e, linked_at: at }];
      return next;
    }
    case "evidence.checked": {
      const { evidence_id, ...check } = event.data;
      const evidence = state.evidence.find((x) => x.evidence_id === evidence_id);
      if (!evidence) throw new InvariantError(`Evidence ${evidence_id} does not exist`);
      // A check of evidence that claims a call must read the object that call acted on.
      const { arguments: args, object_args } = check.read;
      const missing = object_args?.filter((name) => !Object.hasOwn(args, name)) ?? [];
      if (missing.length > 0) {
        throw new InvariantError(`${check.read.tool} identifies its object by ${missing.join(", ")}; the read must pass it`);
      }
      const ref = evidence.invocation?.object_ref;
      if (ref !== undefined) {
        // Checks stored before version 2 name no object arguments; for them any one argument had to match.
        const read = object_args ? [object_args.map((name) => String(args[name])).join("/")] : Object.values(args).map(String);
        if (!read.includes(ref)) {
          const how = object_args ? `reads ${read[0]} (${object_args.join("/")})` : "does not pass it";
          throw new InvariantError(`Evidence ${evidence_id} claims object ${ref}; this check ${how}`);
        }
      }
      const observedKeys = Object.keys(check.observed).sort();
      if (check.result === "unreachable") {
        if (observedKeys.length > 0 || check.unreachable_reason === undefined) {
          throw new InvariantError("An unreachable check has a reason and no observation");
        }
      } else {
        if (check.unreachable_reason !== undefined) {
          throw new InvariantError(`A ${check.result} check has no unreachable reason`);
        }
        if (observedKeys.join("\n") !== Object.keys(check.predicate).sort().join("\n")) {
          throw new InvariantError("A check observes exactly the fields its predicate names");
        }
        if (evaluatePredicate(check.predicate, check.observed) !== check.result) {
          throw new InvariantError(`The observation does not give the result ${check.result}`);
        }
      }
      if (check.object_missing && (observedKeys.length === 0 || Object.values(check.observed).some((v) => v !== null))) {
        throw new InvariantError("A missing object has every named field observed as null");
      }
      next.evidence = state.evidence.map((x) =>
        x.evidence_id !== evidence_id
          ? x
          : {
              ...x,
              latest_check: { ...check, checked_at: at },
              ...(check.result !== "unreachable" && { observed_result: check.result }),
            },
      );
      next.tasks = flagContradictions(state.tasks, next.evidence);
      return next;
    }
  }
}

/**
 * Flags each done task whose evidence was last observed contradicted, and unflags the rest.
 * An unreachable read says nothing about the object, so it neither raises nor clears a flag.
 */
function flagContradictions(tasks: Task[], evidence: Evidence[]): Task[] {
  return tasks.map((t) => {
    const { contradicted_evidence: _previous, ...rest } = t;
    const ids =
      t.status === "done"
        ? evidence
            .filter((e) => e.target.type === "task" && e.target.id === t.task_id)
            .filter((e) => e.observed_result === "contradicted")
            .map((e) => e.evidence_id)
        : [];
    return ids.length > 0 ? { ...rest, contradicted_evidence: ids } : rest;
  });
}

/** Rebuilds a case from its ordered events. Returns undefined for no events. */
export function replay(events: readonly CaseEvent[]): CaseState | undefined {
  return events.reduce<CaseState | undefined>(applyEvent, undefined);
}

export function findTask(state: CaseState, taskId: string): Task | undefined {
  return state.tasks.find((t) => t.task_id === taskId);
}

export function findDecision(state: CaseState, decisionId: string): Decision | undefined {
  return state.decisions.find((d) => d.decision_id === decisionId);
}
