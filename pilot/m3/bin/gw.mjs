// Gateway client used by the pilot's own scripts (setup and checker).
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { readFileSync } from "node:fs";

export async function gateway(tokenFile, name) {
  const token = readFileSync(tokenFile, "utf8").trim();
  const transport = new StreamableHTTPClientTransport(new URL(process.env.GW_URL ?? "http://127.0.0.1:8766/mcp"), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  const client = new Client({ name, version: "0.1.0" });
  await client.connect(transport);
  /** Calls server__tool through toolport_call_tool; returns structured content or throws. */
  const call = async (tool, args = {}) => {
    const res = await client.callTool({ name: "toolport_call_tool", arguments: { name: tool, arguments: args } });
    const text = res.content?.map((c) => c.text ?? "").join("\n");
    if (res.isError) throw new Error(`${tool}: ${text}`);
    return res.structuredContent ?? JSON.parse(text);
  };
  return { call, close: () => transport.close() };
}
