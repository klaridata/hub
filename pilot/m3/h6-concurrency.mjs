// H6 stress test: one client session fires concurrent read calls through the operator gateway,
// then tries to match each call (a "claim" with tool, args and time) to exactly one audit row.
// Read-only calls, so the synthetic world is unchanged. 3 rounds x 24 calls; each round has
// 16 distinct-argument calls and 4 pairs of identical-argument calls (like retries).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const token = readFileSync("/tmp/m3world/operator.token", "utf8").trim();
const transport = new StreamableHTTPClientTransport(new URL("http://127.0.0.1:8765/mcp"), {
  requestInit: { headers: { Authorization: `Bearer ${token}` } },
});
const client = new Client({ name: "h6-test", version: "0.1.0" });
await client.connect(transport);
const canon = (v) => v && typeof v === "object"
  ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(",")}}` : JSON.stringify(v);
const hash = (a) => createHash("sha256").update(canon(a)).digest("hex");

const claims = [];
for (let round = 0; round < 3; round++) {
  const args = [];
  for (let i = 0; i < 16; i++) args.push({ invoice_id: `AP-${1001 + ((round * 16 + i) % 28)}` });
  for (let i = 0; i < 4; i++) { const a = { invoice_id: `AP-${1001 + i}` }; args.push(a, { ...a }); }
  await Promise.all(args.map(async (a) => {
    const started = Date.now();
    await client.callTool({ name: "toolport_call_tool", arguments: { name: "accounting__get_invoice", arguments: a } });
    claims.push({ args: a, started, claimed_at: Date.now() });
  }));
}
await new Promise((r) => setTimeout(r, 6000)); // audit rows are flushed asynchronously
const rows = readFileSync("/tmp/m3gw/audit.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l))
  .filter((r) => r.clientLabel?.startsWith("h6-test") && r.tool === "get_invoice");
const session = rows[0]?.sessionId;
const count = (f) => {
  const n = claims.map((c) => rows.filter((r) => f(r, c)).length);
  return { unique: n.filter((x) => x === 1).length, ambiguous: n.filter((x) => x > 1).length, none: n.filter((x) => x === 0).length };
};
const win = (r, c) => r.ts >= c.started - 5 && r.ts <= c.claimed_at + 5;
console.log(JSON.stringify({
  calls: claims.length, audit_rows: rows.length, sessions: new Set(rows.map((r) => r.sessionId)).size,
  by_tool_and_window: count((r, c) => win(r, c)),
  by_tool_session_and_window: count((r, c) => win(r, c) && r.sessionId === session),
  by_args_hash_and_window: count((r, c) => win(r, c) && r.argsHash === hash(c.args)),
  by_args_hash_only: count((r, c) => r.argsHash === hash(c.args)),
}, null, 2));
await transport.close();
