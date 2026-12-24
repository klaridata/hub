// Aggregates the pilot: invocation-vs-state contradictions per failure type (H1), criteria counts (H3),
// template reuse (H4) and claim-to-audit matching (H6). Reads the world files, the operator gateway's
// audit log and results/{immediate,final}. Prints JSON.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const W = (n) => JSON.parse(readFileSync(`/tmp/m3world/${n}.json`, "utf8"));
const plan = W("plan"), bank = W("bank"), acc = W("accounting");
const template = JSON.parse(readFileSync(join(here, "process-template.json"), "utf8"));
const res = (phase, n) => {
  const p = join(here, "results", phase, `c${String(n).padStart(2, "0")}.json`);
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : null;
};
const canon = (v) => v && typeof v === "object"
  ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(",")}}` : JSON.stringify(v);
const hash = (a) => createHash("sha256").update(canon(a)).digest("hex");
const audit = readFileSync("/tmp/m3gw/audit.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l))
  .filter((r) => r.client === "client:operator" && r.kind !== "session" && ["bank", "accounting"].includes(r.server)
    && !["get_payment", "list_payments", "get_statement", "get_invoice", "list_invoices"].includes(r.tool));

// Map each write row to its object through a reconstructed argsHash.
const byHash = new Map();
const add = (args, obj) => byHash.set(hash(args), [...(byHash.get(hash(args)) ?? []), obj]);
for (const p of bank.payments) {
  const base = Object.fromEntries(["beneficiary_name", "beneficiary_iban", "amount", "reference", "idempotency_key"]
    .filter((k) => p[k] !== undefined).map((k) => [k, p[k]]));
  add(base, { kind: "payment", id: p.payment_id }); add({ ...base, currency: p.currency }, { kind: "payment", id: p.payment_id });
}
for (const inv of Object.values(acc.invoices)) {
  add({ invoice_id: inv.invoice_id }, { kind: "approval", id: inv.invoice_id });
  if (inv.approval_note) add({ invoice_id: inv.invoice_id, note: inv.approval_note }, { kind: "approval", id: inv.invoice_id });
  for (const l of bank.statement) add({ invoice_id: inv.invoice_id, statement_line_id: l.line_id }, { kind: "match", id: inv.invoice_id, line: l.line_id });
}
const fateOf = Object.fromEntries(plan.cases.flatMap((c) => c.invoices.map((i) => [i.invoice_id, i.fate])));
const numToId = Object.fromEntries(Object.values(acc.invoices).map((i) => [i.invoice_number, i.invoice_id]));
const invOfPayment = (p) => numToId[(p.reference.match(/INV-\d{4}/) ?? [])[0]] ??
  Object.values(acc.invoices).find((i) => i.supplier_iban === p.beneficiary_iban && Math.abs(i.amount - p.amount) < 0.005)?.invoice_id;

const rows = audit.map((r) => {
  const objs = byHash.get(r.argsHash) ?? [];
  const o = objs[0];
  let invoice = null, sameDay = null, final = null;
  if (o?.kind === "payment") {
    const p = bank.payments.find((x) => x.payment_id === o.id);
    invoice = invOfPayment(p);
    // Predicate: executed (the template's read). Same day = status the day the call was made.
    sameDay = p.fate === "rejected" ? "accepted" : "executed";
    final = p.status;
  } else if (o?.kind === "match") {
    const inv = acc.invoices[o.id];
    invoice = o.id;
    sameDay = inv.fate === "late_booking" ? "approved (posting queued)" : "paid";
    final = inv.status;
  } else if (o?.kind === "approval") {
    invoice = o.id; sameDay = "approved"; final = acc.invoices[o.id].status;
  }
  const want = { payment: "executed", match: "paid", approval: null }[o?.kind];
  const contradicted = (s) => (want && s ? (r.ok ? s !== want : s === want) : false);
  return { tool: r.tool, ok: r.ok, ts: r.ts, session: r.sessionId, matched_objects: objs.length, object: o?.id ?? null,
    invoice, fate: invoice ? fateOf[invoice] : null, same_day: sameDay, final,
    contradicted_same_day: contradicted(sameDay), contradicted_final: contradicted(final) || (r.ok && o?.kind === "match" && (() => {
      // Ledger says paid but the bank returned the payment behind the matched line.
      const line = bank.statement.find((l) => l.line_id === o.line);
      return bank.payments.find((p) => p.payment_id === line?.payment_id)?.status === "returned";
    })()) };
});

const fates = ["clean", "rejected", "reversed", "timeout", "late_booking", "amount_mismatch"];
const h1 = Object.fromEntries(fates.map((f) => {
  const invs = Object.keys(fateOf).filter((i) => fateOf[i] === f);
  const rs = rows.filter((r) => r.fate === f && r.tool !== "approve_invoice");
  return [f, { invoices: invs.length,
    invoices_where_trigger_ran: invs.filter((i) => rs.some((r) => r.invoice === i &&
      (f === "late_booking" ? r.tool === "match_statement_line" : f === "amount_mismatch" ? true : r.tool === "create_payment"))).length,
    write_calls: rs.length, ok_calls: rs.filter((r) => r.ok).length, failed_calls: rs.filter((r) => !r.ok).length,
    contradicted_same_day: rs.filter((r) => r.contradicted_same_day).length,
    contradicted_by_final: rs.filter((r) => r.contradicted_same_day || r.contradicted_final).length }];
}));

// Criteria (H3) and claims (H6) from the final pass; done-task contradictions from both passes.
const finals = plan.cases.map((c) => res("final", c.case_no)).filter(Boolean);
const imms = plan.cases.map((c) => res("immediate", c.case_no)).filter(Boolean);
const crit = finals.flatMap((f) => Object.values(f.criteria));
const ruleIds = template.outcome_criteria.filter((c) => c.kind === "rule").map((c) => c.id);
const attIds = template.outcome_criteria.filter((c) => c.kind === "attestation").map((c) => c.id);
const doneClaims = (rs) => rs.flatMap((r) => r.claims.filter((c) => c.task_done).map((c) => ({ ...c, case_no: r.case_no })));
const matchStats = (cl) => {
  const s = (k) => ({ unique: cl.filter((c) => c.match[k] === 1).length, ambiguous: cl.filter((c) => c.match[k] > 1).length, none: cl.filter((c) => c.match[k] === 0).length });
  return { claims: cl.length, tool_time: s("m1"), plus_session: s("m2"), plus_args_hash: s("m3") };
};
const fc = doneClaims(finals);
const templateWrites = new Set(template.pairings.map((p) => p.write).filter(Boolean).map((t) => t.split("__")[1]));
const writesByCase = plan.cases.map((c) => ({
  case_no: c.case_no,
  tools: [...new Set(rows.filter((r) => r.invoice && c.invoices.some((i) => i.invoice_id === r.invoice)).map((r) => r.tool))],
}));

console.log(JSON.stringify({
  cases: plan.cases.length, invoices: Object.keys(fateOf).length, operator_sessions: new Set(rows.map((r) => r.session)).size,
  operator_write_calls: rows.length, write_rows_unmapped: rows.filter((r) => !r.object).length,
  write_rows_mapped_to_several_objects: rows.filter((r) => r.matched_objects > 1).length,
  h1_by_fate: h1,
  h1_rows: rows.filter((r) => r.contradicted_same_day || r.contradicted_final),
  done_claims_contradicted: {
    immediate: doneClaims(imms).filter((c) => c.result === "contradicted").map((c) => `c${c.case_no} ${c.task} ${c.object}`),
    final: fc.filter((c) => c.result === "contradicted").map((c) => `c${c.case_no} ${c.task} ${c.object}: ${JSON.stringify(c.observed)}`),
  },
  h3: { invoices: crit.length, rule_criteria_per_invoice: ruleIds.length, attested_per_invoice: attIds.length,
    rule_evaluations: crit.length * ruleIds.length,
    rule_failed: Object.fromEntries(ruleIds.map((k) => [k, crit.filter((x) => !x[k]).length])),
    outcome_rules_all_hold: crit.filter((x) => ruleIds.every((k) => x[k])).length },
  h4: { cases_with_writes: writesByCase.filter((w) => w.tools.length).length,
    cases_with_only_template_writes: writesByCase.filter((w) => w.tools.length && w.tools.every((t) => templateWrites.has(t))).length,
    non_template_writes: writesByCase.filter((w) => w.tools.some((t) => !templateWrites.has(t))) },
  h6_done_claims_final: matchStats(fc),
  h6_by_tool: Object.fromEntries(["approve_invoice", "create_payment", "match_statement_line"].map((t) =>
    [t, matchStats(fc.filter((c) => c.tool.endsWith(t)))])),
}, null, 2));
