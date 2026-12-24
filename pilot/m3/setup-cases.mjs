// Creates one Hub case per payment case (through the gateway) and a per-case `op` wrapper
// for the operator agent. Writes run/cases.json with case IDs and goals.
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gateway } from "./bin/gw.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const WORLD = process.env.M3_WORLD ?? "/tmp/m3world";
const plan = JSON.parse(readFileSync(join(WORLD, "plan.json"), "utf8"));
const gw = await gateway(join(WORLD, "checker.token"), "pilot-setup");
const out = [];

for (const c of plan.cases) {
  const nums = c.invoices.map((i) => `${i.invoice_number} (ledger ${i.invoice_id})`).join(", ");
  const goal = `${c.supplier}'s invoice${c.invoices.length > 1 ? "s" : ""} ${nums} ${
    c.invoices.length > 1 ? "are" : "is"} paid in full by the due date and the books are reconciled.`;
  const { case: hc } = await gw.call("hub__create_case", {
    title: `Pay ${c.supplier} ${c.invoices.map((i) => i.invoice_number).join(", ")}`,
    objective: goal,
    description: "Synthetic pilot case. Success criteria: document received and unchanged; ledger matches the document; " +
      "approved before payment; paid in full exactly once; paid by the due date; reconciled by the due date.",
    actor: "pilot-setup",
  });
  for (const title of ["Invoice received and checked", "Invoice approved", "Payment made", "Payment reconciled in the books"]) {
    await gw.call("hub__add_task", { case_id: hc.case_id, title, actor: "pilot-setup" });
  }
  const dir = join(here, "run", `c${String(c.case_no).padStart(2, "0")}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "op"), `#!/bin/sh
TP_TOKEN_FILE=${WORLD}/operator.token TP_SESSION_FILE=${dir}/session TP_CLIENT_NAME=ap-agent exec node ${here}/bin/tp.mjs "$@"
`);
  chmodSync(join(dir, "op"), 0o755);
  out.push({ case_no: c.case_no, day: c.day, hub_case_id: hc.case_id, goal, op: join(dir, "op"),
    invoices: c.invoices.map((i) => i.invoice_id) });
}
writeFileSync(join(here, "run", "cases.json"), JSON.stringify(out, null, 2));
await gw.close();
console.log(`Created ${out.length} Hub cases`);
