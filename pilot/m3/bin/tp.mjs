#!/usr/bin/env node
// Minimal MCP client for the Toolport gateway over streamable HTTP.
//   tp.mjs tools [filter]          list tools
//   tp.mjs call <tool> [json-args] call a tool and print its result
// Env: TP_URL, TP_TOKEN_FILE (bearer token), TP_SESSION_FILE (reuse one MCP session across calls),
//      TP_CLIENT_NAME (clientInfo name).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const [cmd, name, json] = process.argv.slice(2);
const url = new URL(process.env.TP_URL ?? "http://127.0.0.1:8765/mcp");
const token = readFileSync(process.env.TP_TOKEN_FILE, "utf8").trim();
const sessionFile = process.env.TP_SESSION_FILE;
const sessionId = sessionFile && existsSync(sessionFile) ? readFileSync(sessionFile, "utf8").trim() : undefined;

const transport = new StreamableHTTPClientTransport(url, {
  requestInit: { headers: { Authorization: `Bearer ${token}` } },
  sessionId,
});
const client = new Client({ name: process.env.TP_CLIENT_NAME ?? "tp-cli", version: "0.1.0" });
await client.connect(transport);
if (sessionFile && transport.sessionId) writeFileSync(sessionFile, transport.sessionId);

if (cmd === "tools") {
  const { tools } = await client.listTools();
  for (const t of tools.filter((t) => !name || t.name.includes(name))) {
    const props = Object.entries(t.inputSchema?.properties ?? {})
      .map(([k, v]) => `${k}${t.inputSchema.required?.includes(k) ? "" : "?"}: ${v.type ?? "any"}`)
      .join(", ");
    console.log(`${t.name}(${props})\n    ${(t.description ?? "").split("\n")[0]}`);
  }
} else if (cmd === "call" && name) {
  const res = await client.callTool({ name, arguments: json ? JSON.parse(json) : {} });
  const text = res.content?.map((c) => c.text ?? "").join("\n");
  console.log(res.structuredContent ? JSON.stringify(res.structuredContent, null, 2) : text);
  if (res.isError) process.exitCode = 1;
} else {
  console.error("usage: tp.mjs tools [filter] | tp.mjs call <tool> [json-args]");
  process.exitCode = 2;
}
await transport.close?.();
