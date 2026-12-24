import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { Hub } from "../src/domain/hub.js";
import { createMcpServer } from "../src/mcp/server.js";
import { SqliteEventStore } from "../src/store/sqlite.js";

type Result = { isError?: boolean; content: { type: string; text: string }[] };

async function call(client: Client, name: string, args: Record<string, unknown> = {}) {
  const result = (await client.callTool({ name, arguments: args })) as Result;
  const text = result.content[0]?.text ?? "";
  if (result.isError) throw new Error(text);
  return JSON.parse(text);
}

async function inMemoryClient() {
  const server = createMcpServer(new Hub(new SqliteEventStore(":memory:")), "test");
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "test", version: "1" });
  await client.connect(clientSide);
  return client;
}

describe("MCP server", () => {
  it("exposes the milestone tools", async () => {
    const client = await inMemoryClient();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "add_task",
      "check_evidence",
      "create_case",
      "get_case_context",
      "get_history",
      "link_evidence",
      "list_cases",
      "record_decision",
      "set_task_status",
    ]);
    // Gateways gate calls on these hints; writes only append, so none is destructive.
    const hints = Object.fromEntries(tools.map((t) => [t.name, t.annotations]));
    expect(hints.get_case_context).toMatchObject({ readOnlyHint: true, destructiveHint: false });
    expect(hints.create_case).toMatchObject({ readOnlyHint: false, destructiveHint: false });
    expect(tools.every((t) => t.annotations?.destructiveHint === false)).toBe(true);
    // check_evidence reaches a system outside the hub.
    expect(hints.check_evidence).toMatchObject({ readOnlyHint: false, openWorldHint: true });
  });

  it("runs a case through every tool", async () => {
    const client = await inMemoryClient();
    const { case: created } = await call(client, "create_case", { title: "Launch", objective: "Go live" });
    const case_id = created.case_id;
    // Writes return the changed item and the new version, not the whole case.
    const added = await call(client, "add_task", { case_id, title: "Deploy", actor: "agent" });
    expect(added).toEqual({ case_id, version: 2, task: expect.objectContaining({ task_id: "T1", status: "todo" }) });
    expect(
      await call(client, "set_task_status", { case_id, task_id: "T1", status: "done", note: "live", expected_version: 2 }),
    ).toMatchObject({ version: 3, task: { task_id: "T1", status: "done", status_note: "live" } });
    const {
      decision: { decision_id },
    } = await call(client, "record_decision", {
      case_id,
      title: "Deploy on Fridays",
      rationale: "Low traffic",
      alternatives: ["Mondays"],
    });
    await call(client, "link_evidence", {
      case_id,
      kind: "url",
      uri: "https://example.com/traffic",
      title: "Traffic report",
      target_type: "decision",
      target_id: decision_id,
    });

    const { case: state } = await call(client, "get_case_context", { case_id });
    expect(state).toMatchObject({
      version: 5,
      tasks: [{ task_id: "T1", status: "done" }],
      decisions: [{ decision_id: "D1", alternatives: ["Mondays"] }],
      evidence: [{ evidence_id: "E1", assurance: "reported" }],
    });
    const { case: past } = await call(client, "get_case_context", { case_id, as_of_version: 2 });
    expect(past.tasks).toMatchObject([{ status: "todo" }]);
    const { events } = await call(client, "get_history", { case_id });
    expect(events.map((e: { version: number }) => e.version)).toEqual([1, 2, 3, 4, 5]);
    // Without an actor, writes are attributed to the client's own name ("test").
    expect(events.slice(0, 3).map((e: { reported_actor: string }) => e.reported_actor)).toEqual([
      "test",
      "agent",
      "test",
    ]);
    const { cases } = await call(client, "list_cases");
    expect(cases).toMatchObject([{ case_id, version: 5, task_counts: { done: 1 }, active_decisions: 1 }]);
  });

  it("returns client mistakes as tool errors", async () => {
    const client = await inMemoryClient();
    await expect(call(client, "get_case_context", { case_id: "nope" })).rejects.toThrow(/NotFoundError/);
    const { case: c } = await call(client, "create_case", { title: "A", objective: "B" });
    await expect(call(client, "add_task", { case_id: c.case_id, title: "X", expected_version: 7 })).rejects.toThrow(
      /ConflictError/,
    );
    await expect(
      call(client, "set_task_status", { case_id: c.case_id, task_id: "T1", status: "finished" }),
    ).rejects.toThrow();
  });

  it("starts without printing Node's SQLite experimental warning", () => {
    const db = join(mkdtempSync(join(tmpdir(), "klaridata-")), "hub.sqlite");
    const { stderr } = spawnSync(process.execPath, ["dist/cli.js", "seed-roadmap", "--db", db], { encoding: "utf8" });
    expect(stderr).toMatch(/Created roadmap case/);
    expect(stderr).not.toMatch(/ExperimentalWarning/);
  });

  it("keeps state across independent stdio sessions", async () => {
    const db = join(mkdtempSync(join(tmpdir(), "klaridata-")), "hub.sqlite");
    const session = async () => {
      const client = new Client({ name: "test", version: "1" });
      await client.connect(
        new StdioClientTransport({ command: process.execPath, args: ["dist/cli.js", "serve", "--db", db] }),
      );
      return client;
    };

    const first = await session();
    const { case: c } = await call(first, "create_case", { title: "Persist", objective: "Survive restarts" });
    await call(first, "add_task", { case_id: c.case_id, title: "Check" });
    await first.close();

    const second = await session();
    const { cases } = await call(second, "list_cases");
    expect(cases).toMatchObject([{ case_id: c.case_id, version: 2 }]);
    await call(second, "set_task_status", { case_id: c.case_id, task_id: "T1", status: "done" });
    await second.close();
  });

  it("checks evidence through the configured read-only connection over stdio", async () => {
    const dir = mkdtempSync(join(tmpdir(), "klaridata-"));
    const state = join(dir, "bank.json");
    const setStatus = (status: string) =>
      writeFileSync(state, JSON.stringify({ payments: { "PMT-0001": { payment_id: "PMT-0001", status, amount: 99 } } }));
    setStatus("executed");
    const checker = join(dir, "checker.json");
    const writeChecker = (command: string) =>
      writeFileSync(
        checker,
        JSON.stringify({
          command,
          args: [join(process.cwd(), "test/fixtures/bank-server.mjs")],
          env: { BANK_STATE: state },
          read_tools: { get_payment: { object_args: ["payment_id"], not_found: ["Unknown payment"] } },
        }),
      );
    const client = new Client({ name: "test", version: "1" });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ["dist/cli.js", "serve", "--db", join(dir, "hub.sqlite"), "--checker", checker],
      }),
    );
    const { case: c } = await call(client, "create_case", { title: "Pay", objective: "Pay a supplier" });
    const case_id = c.case_id;
    await call(client, "add_task", { case_id, title: "Pay invoice" });
    await call(client, "link_evidence", {
      case_id,
      kind: "note",
      uri: "bank:PMT-0001",
      title: "Payment",
      target_type: "task",
      target_id: "T1",
      invocation: { tool: "create_payment", object_ref: "PMT-0001" },
    });
    await call(client, "set_task_status", { case_id, task_id: "T1", status: "done" });
    const check = { case_id, evidence_id: "E1", tool: "get_payment", arguments: { payment_id: "PMT-0001" }, expect: { "payment.status": "executed" } };

    // Without a configuration the tool says what to create, and records nothing.
    await expect(call(client, "check_evidence", check)).rejects.toThrow(/No read-only checker connection is configured: create .*checker.json/);

    writeChecker(process.execPath);
    expect(await call(client, "check_evidence", check)).toMatchObject({
      version: 5,
      evidence: { latest_check: { result: "confirmed", observed: { "payment.status": "executed" } } },
      task: { status: "done" },
    });
    setStatus("returned");
    expect(await call(client, "check_evidence", check)).toMatchObject({
      evidence: { latest_check: { result: "contradicted", observed: { "payment.status": "returned" } } },
      task: { status: "done", contradicted_evidence: ["E1"] },
    });

    // The server offers a write tool, but the hub calls only tools in read_tools.
    await expect(
      call(client, "check_evidence", { ...check, tool: "create_payment" }),
    ).rejects.toThrow(/create_payment is not in read_tools/);
    expect(JSON.parse(readFileSync(state, "utf8")).payments["PMT-0001"].status).toBe("returned");

    // A read of another object than the evidence claims is refused before the hub connects.
    await expect(
      call(client, "check_evidence", { ...check, arguments: { payment_id: "PMT-0002" } }),
    ).rejects.toThrow(/Evidence E1 claims object PMT-0001/);

    // An object the system says does not exist contradicts the claim.
    writeFileSync(state, JSON.stringify({ payments: {} }));
    expect(await call(client, "check_evidence", check)).toMatchObject({
      evidence: { latest_check: { result: "contradicted", object_missing: true, observed: { "payment.status": null } } },
      task: { contradicted_evidence: ["E1"] },
    });

    // Any other error the server answers with, and a server that cannot start, are unreachable.
    writeFileSync(state, "not json");
    expect(await call(client, "check_evidence", check)).toMatchObject({
      evidence: { latest_check: { result: "unreachable", unreachable_reason: "tool_error", observed: {} } },
    });
    writeChecker(join(dir, "missing-command"));
    expect(await call(client, "check_evidence", check)).toMatchObject({
      version: 9,
      evidence: { latest_check: { result: "unreachable", unreachable_reason: "connection_failed" } },
    });
    await client.close();
  });
});
