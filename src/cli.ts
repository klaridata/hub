#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { prettifyError, ZodError } from "zod";
import { Hub, HubError } from "./domain/hub.js";
import { McpEvidenceReader } from "./mcp/checker.js";
import { createMcpServer } from "./mcp/server.js";
import { seedRoadmap } from "./seed/roadmap.js";

const USAGE = `Usage: klaridata-hub [serve | seed-roadmap | check-evidence] [options]

  serve          Run the MCP server on stdio (default).
  seed-roadmap   Create the Klaridata roadmap case unless it exists.
  check-evidence <case_id> <evidence_id> --tool <read tool> [--args <json>] --expect <json> [--actor <name>]
                 Read an object back through the checker connection, record the check, and print it.

  --db <path>       SQLite database file. Default: $KLARIDATA_HUB_DB or ~/.klaridata/hub.sqlite
  --checker <path>  Read-only checker connection. Default: $KLARIDATA_HUB_CHECKER or ~/.klaridata/checker.json`;

const { values, positionals } = parseArgs({
  options: {
    db: { type: "string" },
    checker: { type: "string" },
    tool: { type: "string" },
    args: { type: "string" },
    expect: { type: "string" },
    actor: { type: "string" },
    help: { type: "boolean", short: "h" },
  },
  allowPositionals: true,
});
const command = positionals[0] ?? "serve";
const checkArgsMissing = command === "check-evidence" && (positionals.length !== 3 || !values.tool || !values.expect);
if (values.help || !["serve", "seed-roadmap", "check-evidence"].includes(command) || checkArgsMissing) {
  console.error(USAGE);
  process.exit(values.help ? 0 : 2);
}

// node:sqlite prints an ExperimentalWarning on every start. Replace Node's warning
// printer with one that skips only that warning, before the store loads node:sqlite.
process.removeAllListeners("warning");
process.on("warning", (w) => {
  if (!(w.name === "ExperimentalWarning" && /SQLite/i.test(w.message))) console.error(`${w.name}: ${w.message}`);
});
const { SqliteEventStore } = await import("./store/sqlite.js");

const dbPath = values.db ?? process.env.KLARIDATA_HUB_DB ?? join(homedir(), ".klaridata", "hub.sqlite");
const checkerPath = values.checker ?? process.env.KLARIDATA_HUB_CHECKER ?? join(homedir(), ".klaridata", "checker.json");
const store = new SqliteEventStore(dbPath);
const hub = new Hub(store, new McpEvidenceReader(checkerPath));

if (command === "seed-roadmap") {
  const { case_id, created } = seedRoadmap(hub);
  console.error(`${created ? "Created" : "Found existing"} roadmap case ${case_id} in ${dbPath}`);
  store.close();
} else if (command === "check-evidence") {
  try {
    const [, case_id, evidence_id] = positionals as [string, string, string];
    const { evidence } = await hub.checkEvidence(
      case_id,
      { evidence_id, read: { tool: values.tool!, arguments: JSON.parse(values.args ?? "{}") }, predicate: JSON.parse(values.expect!) },
      { actor: values.actor },
    );
    console.log(JSON.stringify(evidence.latest_check, null, 2));
  } catch (err) {
    const known = err instanceof HubError || err instanceof SyntaxError || err instanceof ZodError;
    if (!known) throw err;
    console.error(`${err.name}: ${err instanceof ZodError ? prettifyError(err) : err.message}`);
    process.exitCode = 1;
  } finally {
    store.close();
  }
} else {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
  const server = createMcpServer(hub, pkg.version);
  await server.connect(new StdioServerTransport());
  // stdout carries the MCP protocol; log only to stderr.
  console.error(`klaridata-hub ${pkg.version} serving MCP on stdio, database ${dbPath}`);
}
