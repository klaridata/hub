// Shared helpers for the pilot's mock systems. Synthetic data only.
// Each system keeps its state in $M3_WORLD/<name>.json and reads the simulated
// date from $M3_WORLD/clock.json, so delayed failures surface as the clock moves.
import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

const WORLD = process.env.M3_WORLD;
if (!WORLD) throw new Error("M3_WORLD is not set");

export const today = () => JSON.parse(readFileSync(join(WORLD, "clock.json"), "utf8")).today;
export const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
export const load = (name) => JSON.parse(readFileSync(join(WORLD, `${name}.json`), "utf8"));
export const save = (name, data) => {
  const p = join(WORLD, `${name}.json`);
  writeFileSync(`${p}.tmp`, JSON.stringify(data, null, 2));
  renameSync(`${p}.tmp`, p);
};

const ok = (data) => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });
const fail = (message) => ({ isError: true, content: [{ type: "text", text: message }] });

/** Starts a stdio MCP server; each tool handler returns data or throws Error for a tool error. */
export async function serve(name, instructions, tools) {
  const server = new McpServer({ name, version: "0.1.0" }, { instructions });
  for (const t of tools) {
    server.registerTool(
      t.name,
      {
        description: t.description,
        inputSchema: t.input,
        annotations: { readOnlyHint: !!t.readOnly, destructiveHint: false, openWorldHint: false },
      },
      async (args) => {
        try {
          return ok(await t.run(args ?? {}));
        } catch (e) {
          return fail(e.message);
        }
      },
    );
  }
  await server.connect(new StdioServerTransport());
}
