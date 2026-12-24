// A synthetic bank MCP server on stdio for checker tests. It keeps payments in
// the JSON file named by $BANK_STATE and offers one read and one write tool.
import { readFileSync, writeFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const file = process.env.BANK_STATE;
const load = () => JSON.parse(readFileSync(file, "utf8"));
const result = (data) => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });

const server = new McpServer({ name: "bank", version: "1" });
server.registerTool("get_payment", { inputSchema: { payment_id: z.string() } }, async ({ payment_id }) => {
  const payment = load().payments[payment_id];
  return payment ? result({ payment }) : { isError: true, content: [{ type: "text", text: `Unknown payment ${payment_id}` }] };
});
server.registerTool("create_payment", { inputSchema: { payment_id: z.string() } }, async ({ payment_id }) => {
  const state = load();
  state.payments[payment_id] = { payment_id, status: "executed" };
  writeFileSync(file, JSON.stringify(state));
  return result({ payment: state.payments[payment_id] });
});
await server.connect(new StdioServerTransport());
