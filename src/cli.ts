#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { Hub } from "./domain/hub.js";
import { createMcpServer } from "./mcp/server.js";
import { seedRoadmap } from "./seed/roadmap.js";

const USAGE = `Usage: klaridata-hub [serve | seed-roadmap] [--db <path>]

  serve          Run the MCP server on stdio (default).
  seed-roadmap   Create the Klaridata roadmap case unless it exists.

  --db <path>    SQLite database file. Default: $KLARIDATA_HUB_DB or ~/.klaridata/hub.sqlite`;

const { values, positionals } = parseArgs({
  options: { db: { type: "string" }, help: { type: "boolean", short: "h" } },
  allowPositionals: true,
});
const command = positionals[0] ?? "serve";
if (values.help || !["serve", "seed-roadmap"].includes(command)) {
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
const store = new SqliteEventStore(dbPath);
const hub = new Hub(store);

if (command === "seed-roadmap") {
  const { case_id, created } = seedRoadmap(hub);
  console.error(`${created ? "Created" : "Found existing"} roadmap case ${case_id} in ${dbPath}`);
  store.close();
} else {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
  const server = createMcpServer(hub, pkg.version);
  await server.connect(new StdioServerTransport());
  // stdout carries the MCP protocol; log only to stderr.
  console.error(`klaridata-hub ${pkg.version} serving MCP on stdio, database ${dbPath}`);
}
