import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { ConflictError, Hub, HubError, NotFoundError } from "../src/domain/hub.js";
import { replay } from "../src/domain/state.js";
import { seedRoadmap } from "../src/seed/roadmap.js";
import { SqliteEventStore } from "../src/store/sqlite.js";

const tempDb = () => join(mkdtempSync(join(tmpdir(), "klaridata-")), "hub.sqlite");

function newCase(hub = new Hub(new SqliteEventStore(":memory:"))) {
  const { case_id } = hub.createCase({ title: "Ship v1", objective: "Release the first version" });
  return { hub, case_id };
}

describe("state reconstruction", () => {
  it("rebuilds every past version exactly as it was", () => {
    const { hub, case_id } = newCase();
    hub.addTask(case_id, { title: "Write docs" }); // v2
    hub.addTask(case_id, { title: "Write tests" }); // v3
    hub.setTaskStatus(case_id, { task_id: "T1", status: "in_progress" }); // v4
    hub.setTaskStatus(case_id, { task_id: "T1", status: "done", note: "merged" }); // v5
    hub.recordDecision(case_id, { title: "Use SQLite", rationale: "Local and simple" }); // v6
    hub.recordDecision(case_id, { title: "Use Postgres", rationale: "Shared", supersedes: "D1" }); // v7

    const status = (v: number) => hub.getCase(case_id, { version: v }).tasks.map((t) => t.status);
    expect(status(2)).toEqual(["todo"]);
    expect(status(3)).toEqual(["todo", "todo"]);
    expect(status(4)).toEqual(["in_progress", "todo"]);
    expect(status(5)).toEqual(["done", "todo"]);

    expect(hub.getCase(case_id, { version: 6 }).decisions.map((d) => d.status)).toEqual(["active"]);
    const now = hub.getCase(case_id);
    expect(now.version).toBe(7);
    expect(now.decisions.map((d) => [d.decision_id, d.status, d.superseded_by])).toEqual([
      ["D1", "superseded", "D2"],
      ["D2", "active", undefined],
    ]);
    // Replaying the stored history yields the same state as the query.
    expect(replay(hub.getHistory(case_id))).toEqual(now);
    expect(hub.getHistory(case_id, { from: 4, to: 5 }).map((e) => e.type)).toEqual([
      "task.status_changed",
      "task.status_changed",
    ]);

    // A task shows the note of its latest status change, and only that one.
    const notes = (v?: number) => hub.getCase(case_id, { version: v }).tasks.map((t) => t.status_note);
    expect(notes(4)).toEqual([undefined, undefined]);
    expect(notes(5)).toEqual(["merged", undefined]);
    hub.setTaskStatus(case_id, { task_id: "T1", status: "todo" });
    expect(notes()).toEqual([undefined, undefined]);
  });

  it("reconstructs by time and reports cases that did not exist yet", () => {
    const { hub, case_id } = newCase();
    const created = hub.getCase(case_id).created_at;
    expect(hub.getCase(case_id, { time: created }).version).toBe(1);
    expect(() => hub.getCase(case_id, { version: 2 })).toThrow(/version 2 does not exist yet/);
    expect(() => hub.getCase(case_id, { time: "2000-01-01T00:00:00Z" })).toThrow(/did not exist/);
    expect(() => hub.getCase("missing")).toThrow(NotFoundError);
  });
});

describe("commands", () => {
  it("rejects writes that break invariants without appending anything", () => {
    const { hub, case_id } = newCase();
    hub.addTask(case_id, { title: "A" });
    hub.recordDecision(case_id, { title: "X", rationale: "Y" });
    hub.recordDecision(case_id, { title: "X2", rationale: "Y", supersedes: "D1" });
    const before = hub.getCase(case_id).version;

    expect(() => hub.setTaskStatus(case_id, { task_id: "T1", status: "todo" })).toThrow(/already todo/);
    expect(() => hub.setTaskStatus(case_id, { task_id: "T9", status: "done" })).toThrow(NotFoundError);
    expect(() => hub.recordDecision(case_id, { title: "Z", rationale: "Y", supersedes: "D1" })).toThrow(
      /already superseded/,
    );
    const evidence = { kind: "url", uri: "https://example.com", title: "Doc" } as const;
    expect(() => hub.linkEvidence(case_id, { ...evidence, target_type: "task", target_id: "T9" })).toThrow(
      HubError,
    );
    expect(() => hub.linkEvidence(case_id, { ...evidence, target_type: "task" })).toThrow(/needs an id/);
    expect(() => hub.linkEvidence(case_id, { ...evidence, target_type: "case", target_id: "T1" })).toThrow(
      /takes no id/,
    );
    expect(() => hub.addTask(case_id, { title: "   " })).toThrow();
    expect(hub.getCase(case_id).version).toBe(before);
  });

  it("marks evidence as reported and records the reported actor", () => {
    const { hub, case_id } = newCase();
    hub.addTask(case_id, { title: "A" });
    const { evidence_id, case: state } = hub.linkEvidence(
      case_id,
      { kind: "git_commit", uri: "abc1234", title: "Fix", target_type: "task", target_id: "T1" },
      { actor: "agent-7" },
    );
    expect(evidence_id).toBe("E1");
    expect(state.evidence[0]).toMatchObject({ assurance: "reported", target: { type: "task", id: "T1" } });
    expect(hub.getHistory(case_id).at(-1)?.reported_actor).toBe("agent-7");
  });

  it("rejects a stale expected_version", () => {
    const { hub, case_id } = newCase();
    hub.addTask(case_id, { title: "A" }, { expected_version: 1 });
    expect(() => hub.addTask(case_id, { title: "B" }, { expected_version: 1 })).toThrow(ConflictError);
  });

  it("re-validates and retries when another process writes first", () => {
    const path = tempDb();
    const other = new Hub(new SqliteEventStore(path));
    const { case_id } = other.createCase({ title: "Shared", objective: "Two writers" });

    // A store whose first append loses the race to the other process.
    const store = new SqliteEventStore(path);
    const append = store.append.bind(store);
    let raced = false;
    store.append = (...args) => {
      if (!raced) {
        raced = true;
        other.addTask(case_id, { title: "From the other session" });
      }
      return append(...args);
    };
    const { task_id } = new Hub(store).addTask(case_id, { title: "Mine" });

    expect(task_id).toBe("T2");
    expect(other.getCase(case_id).tasks.map((t) => [t.task_id, t.title])).toEqual([
      ["T1", "From the other session"],
      ["T2", "Mine"],
    ]);
  });

  it("says when it gave up retrying, unlike a stale expected_version", () => {
    const path = tempDb();
    const other = new Hub(new SqliteEventStore(path));
    const { case_id } = other.createCase({ title: "Busy", objective: "Constant writers" });

    // Every append loses the race.
    const store = new SqliteEventStore(path);
    const append = store.append.bind(store);
    store.append = (...args) => {
      other.addTask(case_id, { title: "Interloper" });
      return append(...args);
    };
    expect(() => new Hub(store).addTask(case_id, { title: "Mine" })).toThrow(/gave up after 3 attempts/);
    expect(other.getCase(case_id).tasks.map((t) => t.title)).not.toContain("Mine");
  });
});

describe("sqlite store", () => {
  it("refuses to update or delete events", () => {
    const path = tempDb();
    newCase(new Hub(new SqliteEventStore(path)));
    const db = new DatabaseSync(path);
    expect(() => db.exec("UPDATE events SET type = 'x'")).toThrow(/append-only/);
    expect(() => db.exec("DELETE FROM events")).toThrow(/append-only/);
  });

  it("creates its database directory readable by the user only", () => {
    const dir = join(mkdtempSync(join(tmpdir(), "klaridata-")), "nested");
    new SqliteEventStore(join(dir, "hub.sqlite")).close();
    expect(statSync(dir).mode & 0o777).toBe(0o700);
  });
});

describe("roadmap seed", () => {
  it("creates the roadmap once", () => {
    const hub = new Hub(new SqliteEventStore(":memory:"));
    const first = seedRoadmap(hub);
    expect(seedRoadmap(hub)).toEqual({ case_id: first.case_id, created: false });
    const state = hub.getCase(first.case_id);
    expect(state.tasks[0]?.status).toBe("in_progress");
    expect(state.decisions.every((d) => state.evidence.some((e) => e.target.id === d.decision_id))).toBe(true);
    // Links are pinned to a commit, so the documents they point to cannot change.
    expect(state.evidence.map((e) => e.uri).filter((u) => !/\/blob\/[0-9a-f]{40}\//.test(u))).toEqual([]);
  });
});
