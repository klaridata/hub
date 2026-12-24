import { mkdtempSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { ConflictError, Hub, HubError, NotFoundError, type ReadOutcome } from "../src/domain/hub.js";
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

  it("records progress on an unchanged status only when given a note", () => {
    const { hub, case_id } = newCase();
    hub.addTask(case_id, { title: "Write docs" });
    hub.setTaskStatus(case_id, { task_id: "T1", status: "in_progress", note: "outline" });
    hub.setTaskStatus(case_id, { task_id: "T1", status: "in_progress", note: "first draft" });
    expect(hub.getCase(case_id).tasks[0]).toMatchObject({ status: "in_progress", status_note: "first draft" });
    expect(hub.getCase(case_id, { version: 3 }).tasks[0]?.status_note).toBe("outline");
    expect(() => hub.setTaskStatus(case_id, { task_id: "T1", status: "in_progress" })).toThrow(/already in_progress/);
    expect(hub.getCase(case_id).version).toBe(4);
    expect(replay(hub.getHistory(case_id))).toEqual(hub.getCase(case_id));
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

describe("evidence checks", () => {
  /** A reader whose answer the test changes, as a system of record changes over time. */
  function fakeReader(objectArgs = ["payment_id"]) {
    const reader = {
      objectArgs: () => objectArgs,
      next: { ok: true, value: {} } as ReadOutcome,
      calls: [] as unknown[],
      read: async (tool: string, args: unknown) => {
        reader.calls.push({ tool, args });
        return reader.next;
      },
    };
    return reader;
  }
  const payment = (status: string) => ({
    ok: true as const,
    value: { payment: { payment_id: "PMT-0001", status, amount: 1250.5, beneficiary_iban: "DE00SYNTH000000000001" } },
  });
  const read = { tool: "bank__get_payment", arguments: { payment_id: "PMT-0001" } };

  it("flags a done task once a later read-back contradicts its evidence", async () => {
    const reader = fakeReader();
    const { hub, case_id } = newCase(new Hub(new SqliteEventStore(":memory:"), reader));
    hub.addTask(case_id, { title: "Pay invoice" });
    hub.addTask(case_id, { title: "Pay another invoice" });
    const invocation = { tool: "bank__create_payment", object_ref: "PMT-0001", args_hash: "a".repeat(64) };
    const evidence = { kind: "note", uri: "bank:PMT-0001", title: "Payment" } as const;
    hub.linkEvidence(case_id, { ...evidence, target_type: "task", target_id: "T1", invocation }); // E1
    hub.linkEvidence(case_id, { ...evidence, target_type: "task", target_id: "T1" }); // E2
    hub.linkEvidence(case_id, { ...evidence, target_type: "task", target_id: "T2" }); // E3
    hub.setTaskStatus(case_id, { task_id: "T1", status: "done" });
    hub.setTaskStatus(case_id, { task_id: "T2", status: "done" });
    const check = (evidence_id: string, status: string) =>
      hub.checkEvidence(case_id, { evidence_id, read, predicate: { "payment.status": status } });

    reader.next = payment("executed");
    const first = await check("E1", "executed");
    expect(first.evidence.invocation).toEqual(invocation);
    expect(first.evidence.latest_check).toMatchObject({
      level: "state_verified",
      method: "read_back",
      read,
      result: "confirmed",
      // Only the field the predicate names, not the amount or IBAN the read also returned.
      observed: { "payment.status": "executed" },
    });
    await check("E2", "executed");
    expect(hub.getCase(case_id).tasks.map((t) => t.contradicted_evidence)).toEqual([undefined, undefined]);

    reader.next = payment("returned");
    const second = await check("E1", "executed");
    expect(second.evidence.latest_check).toMatchObject({ result: "contradicted", observed: { "payment.status": "returned" } });
    // T1 is flagged for E1 only; E2's latest check still confirms, and T2's evidence was never contradicted.
    expect(hub.getCase(case_id).tasks.map((t) => t.contradicted_evidence)).toEqual([["E1"], undefined]);

    // A task that is not done is not flagged, and is flagged again when done.
    hub.setTaskStatus(case_id, { task_id: "T1", status: "in_progress" });
    expect(hub.getCase(case_id).tasks[0]?.contradicted_evidence).toBeUndefined();
    hub.setTaskStatus(case_id, { task_id: "T1", status: "done" });
    expect(hub.getCase(case_id).tasks[0]?.contradicted_evidence).toEqual(["E1"]);

    // A missing field contradicts; an unreachable read records why and observes nothing.
    await hub.checkEvidence(case_id, { evidence_id: "E3", read, predicate: { "payment.returned_on": "2027-01-06" } });
    expect(hub.getCase(case_id).evidence[2]?.latest_check).toMatchObject({
      result: "contradicted",
      observed: { "payment.returned_on": null },
    });
    reader.next = { ok: false, reason: "connection_failed" };
    const third = await check("E1", "executed");
    expect(third.evidence).toMatchObject({
      latest_check: { result: "unreachable", unreachable_reason: "connection_failed", observed: {} },
      observed_result: "contradicted",
    });
    // An outage says nothing about the payment, so T1 stays flagged; T2 is now flagged for E3.
    expect(hub.getCase(case_id).tasks.map((t) => t.contradicted_evidence)).toEqual([["E1"], ["E3"]]);
    // A later read that confirms again clears the flag.
    reader.next = payment("executed");
    await check("E1", "executed");
    expect(hub.getCase(case_id).tasks.map((t) => t.contradicted_evidence)).toEqual([undefined, ["E3"]]);
    expect(replay(hub.getHistory(case_id))).toEqual(hub.getCase(case_id));
  });

  it("refuses a check that reads another object than the evidence claims", async () => {
    const reader = fakeReader();
    const { hub, case_id } = newCase(new Hub(new SqliteEventStore(":memory:"), reader));
    hub.addTask(case_id, { title: "Pay invoice" });
    const invocation = { tool: "bank__create_payment", object_ref: "PMT-1" };
    hub.linkEvidence(case_id, { kind: "note", uri: "bank:PMT-1", title: "Payment", target_type: "task", target_id: "T1", invocation });
    hub.linkEvidence(case_id, { kind: "note", uri: "bank:any", title: "No claim", target_type: "task", target_id: "T1" });
    hub.setTaskStatus(case_id, { task_id: "T1", status: "done" });
    const before = hub.getCase(case_id).version;

    // PMT-2 executed, but the evidence claims PMT-1, so reading PMT-2 must not confirm it.
    reader.next = payment("executed");
    const other = { tool: "bank__get_payment", arguments: { payment_id: "PMT-2" } };
    await expect(
      hub.checkEvidence(case_id, { evidence_id: "E1", read: other, predicate: { "payment.status": "executed" } }),
    ).rejects.toThrow(new HubError("Evidence E1 claims object PMT-1; this check reads PMT-2 (payment_id)"));
    // Naming the claimed object in some other argument does not help, nor does leaving the object out.
    for (const args of <Record<string, string>[]>[{ payment_id: "PMT-2", note: "PMT-1" }, { note: "PMT-1" }]) {
      const sneaky = { tool: "bank__get_payment", arguments: args };
      await expect(
        hub.checkEvidence(case_id, { evidence_id: "E1", read: sneaky, predicate: { "payment.status": "executed" } }),
      ).rejects.toThrow(HubError);
    }
    expect(reader.calls).toEqual([]);
    expect(hub.getCase(case_id).version).toBe(before);

    // The claimed object can be checked; evidence without a claim reads anything.
    reader.next = payment("returned");
    const own = { tool: "bank__get_payment", arguments: { payment_id: "PMT-1" } };
    await hub.checkEvidence(case_id, { evidence_id: "E1", read: own, predicate: { "payment.status": "executed" } });
    await hub.checkEvidence(case_id, { evidence_id: "E2", read: other, predicate: { "payment.status": "returned" } });
    expect(hub.getCase(case_id).tasks[0]?.contradicted_evidence).toEqual(["E1"]);
  });

  it("binds every part of the object reference", async () => {
    const reader = fakeReader(["owner", "repo", "tag"]);
    const { hub, case_id } = newCase(new Hub(new SqliteEventStore(":memory:"), reader));
    const invocation = { tool: "release_create", object_ref: "klaridata/hub/v0.1.0" };
    hub.linkEvidence(case_id, { kind: "note", uri: "release", title: "Release", target_type: "case", invocation });
    reader.next = { ok: true, value: { draft: false } };
    const check = (owner: string) =>
      hub.checkEvidence(case_id, {
        evidence_id: "E1",
        read: { tool: "get_release_by_tag", arguments: { owner, repo: "hub", tag: "v0.1.0" } },
        predicate: { draft: false },
      });
    await expect(check("someone-else")).rejects.toThrow(/reads someone-else\/hub\/v0.1.0 \(owner\/repo\/tag\)/);
    expect((await check("klaridata")).evidence.latest_check).toMatchObject({
      result: "confirmed",
      read: { object_args: ["owner", "repo", "tag"] },
    });
  });

  it("contradicts a claim about an object the system says does not exist", async () => {
    const reader = fakeReader();
    const { hub, case_id } = newCase(new Hub(new SqliteEventStore(":memory:"), reader));
    hub.addTask(case_id, { title: "Pay invoice" });
    hub.setTaskStatus(case_id, { task_id: "T1", status: "done" });
    const invocation = { tool: "bank__create_payment", object_ref: "PMT-0001" };
    hub.linkEvidence(case_id, { kind: "note", uri: "bank:PMT-0001", title: "Payment", target_type: "task", target_id: "T1", invocation });
    reader.next = { ok: false, reason: "not_found" };
    const { evidence } = await hub.checkEvidence(case_id, { evidence_id: "E1", read, predicate: { "payment.status": "executed" } });
    expect(evidence.latest_check).toMatchObject({ result: "contradicted", object_missing: true, observed: { "payment.status": null } });
    expect(evidence.latest_check?.unreachable_reason).toBeUndefined();
    expect(hub.getCase(case_id).tasks[0]?.contradicted_evidence).toEqual(["E1"]);
    expect(replay(hub.getHistory(case_id))).toEqual(hub.getCase(case_id));
  });

  it("replays a check stored at schema version 1 under its original rule", () => {
    const path = tempDb();
    const { hub, case_id } = newCase(new Hub(new SqliteEventStore(path)));
    const invocation = { tool: "bank__create_payment", object_ref: "PMT-1" };
    hub.linkEvidence(case_id, { kind: "note", uri: "bank:PMT-1", title: "Payment", target_type: "case", invocation });
    const data = {
      evidence_id: "E1",
      level: "state_verified",
      method: "read_back",
      read: { tool: "bank__list_payments", arguments: { reference_contains: "PMT-1" } },
      predicate: { status: "executed" },
      result: "confirmed",
      observed: { status: "executed" },
      observed_at: "2026-12-24T21:00:00.000Z",
    };
    const db = new DatabaseSync(path);
    db.prepare(
      `INSERT INTO events (event_id, case_id, version, type, schema_version, recorded_at, reported_actor, data)
       VALUES ('old-check', ?, 3, 'evidence.checked', 1, '2099-01-01T00:00:00.000Z', NULL, ?)`,
    ).run(case_id, JSON.stringify(data));
    db.close();
    expect(hub.getCase(case_id).evidence[0]?.observed_result).toBe("confirmed");
  });

  it("matches a numeric ID in the read with the claimed reference", async () => {
    const reader = fakeReader(["issue_number"]);
    const { hub, case_id } = newCase(new Hub(new SqliteEventStore(":memory:"), reader));
    const invocation = { tool: "issue_write", object_ref: "12" };
    hub.linkEvidence(case_id, { kind: "note", uri: "issue:12", title: "Issue", target_type: "case", invocation });
    reader.next = payment("executed");
    const read = (issue_number: number) => ({ tool: "issue_read", arguments: { issue_number } });
    const predicate = { "payment.status": "executed" };
    await expect(hub.checkEvidence(case_id, { evidence_id: "E1", read: read(13), predicate })).rejects.toThrow(HubError);
    const { evidence } = await hub.checkEvidence(case_id, { evidence_id: "E1", read: read(12), predicate });
    expect(evidence.observed_result).toBe("confirmed");
  });

  it("compares strictly and keeps only small scalar observations", async () => {
    const reader = fakeReader();
    const { hub, case_id } = newCase(new Hub(new SqliteEventStore(":memory:"), reader));
    hub.linkEvidence(case_id, { kind: "note", uri: "x", title: "X", target_type: "case" });
    reader.next = { ok: true, value: { amount: "1250.5", nested: { deep: true }, long: "x".repeat(201) } };
    const { evidence } = await hub.checkEvidence(case_id, {
      evidence_id: "E1",
      read,
      predicate: { amount: 1250.5, nested: true, "nested.deep": true, long: "x" },
    });
    expect(evidence.latest_check).toMatchObject({
      result: "contradicted",
      observed: { amount: "1250.5", nested: null, "nested.deep": true, long: null },
    });
  });

  it("checks nothing without a connection or for unknown evidence", async () => {
    const { hub, case_id } = newCase();
    hub.linkEvidence(case_id, { kind: "note", uri: "x", title: "X", target_type: "case" });
    await expect(hub.checkEvidence(case_id, { evidence_id: "E1", read, predicate: { a: 1 } })).rejects.toThrow(
      /No read-only checker connection/,
    );
    const reader = fakeReader();
    const withReader = new Hub(new SqliteEventStore(":memory:"), reader);
    const other = newCase(withReader).case_id;
    await expect(withReader.checkEvidence(other, { evidence_id: "E9", read, predicate: { a: 1 } })).rejects.toThrow(
      NotFoundError,
    );
    await expect(withReader.checkEvidence(other, { evidence_id: "E9", read, predicate: {} })).rejects.toThrow();
    expect(reader.calls).toEqual([]);
    expect(hub.getCase(case_id).version).toBe(2);
  });
});

describe("sqlite store", () => {
  it("replays evidence stored at schema version 1 and stores new evidence at version 2", () => {
    const path = tempDb();
    const { hub, case_id } = newCase(new Hub(new SqliteEventStore(path)));
    const db = new DatabaseSync(path);
    const v1 = { evidence_id: "E1", kind: "url", uri: "https://example.com", title: "Old", target: { type: "case" }, assurance: "reported" };
    db.prepare(
      `INSERT INTO events (event_id, case_id, version, type, schema_version, recorded_at, reported_actor, data)
       VALUES ('old-1', ?, 2, 'evidence.linked', 1, '2026-12-01T00:00:00.000Z', NULL, ?)`,
    ).run(case_id, JSON.stringify(v1));
    expect(hub.getCase(case_id).evidence).toMatchObject([{ evidence_id: "E1", title: "Old" }]);
    hub.linkEvidence(case_id, { kind: "note", uri: "y", title: "New", target_type: "case" });
    expect(db.prepare("SELECT type, schema_version FROM events ORDER BY version").all()).toEqual([
      { type: "case.created", schema_version: 1 },
      { type: "evidence.linked", schema_version: 1 },
      { type: "evidence.linked", schema_version: 2 },
    ]);
    // A version this hub does not know yet is refused rather than misread.
    db.prepare(
      `INSERT INTO events (event_id, case_id, version, type, schema_version, recorded_at, reported_actor, data)
       VALUES ('future', ?, 4, 'task.added', 2, '2026-12-01T00:00:00.000Z', NULL, '{}')`,
    ).run(case_id);
    expect(() => hub.getCase(case_id)).toThrow(/Unsupported schema version 2 for task.added/);
  });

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
