// The checker. For each case: extract the operator's claims from the Hub, match them to gateway
// audit rows, read back state through the checker's read-only gateway tools (template pairings),
// evaluate the outcome criteria, record the checks in the Hub as notes, and write a JSON result.
// Usage: node check.mjs <phase> <case_no...>
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gateway } from "./bin/gw.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const WORLD = "/tmp/m3world";
const AUDIT = "/tmp/m3gw/audit.jsonl";
const [phase, ...nums] = process.argv.slice(2);
const cases = JSON.parse(readFileSync(join(here, "run/cases.json"), "utf8"));
const template = JSON.parse(readFileSync(join(here, "process-template.json"), "utf8"));
const today = JSON.parse(readFileSync(join(WORLD, "clock.json"), "utf8")).today;
const gw = await gateway(join(WORLD, "checker.token"), "hub-checker");

const canon = (v) =>
  Array.isArray(v) ? `[${v.map(canon).join(",")}]`
  : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(",")}}`
  : JSON.stringify(v);
const argsHash = (args) => createHash("sha256").update(canon(args)).digest("hex");
const audit = readFileSync(AUDIT, "utf8").trim().split("\n").map((l) => JSON.parse(l))
  .filter((r) => r.client === "client:operator" && r.kind !== "session" && r.server !== "toolport");
const TASK_WRITE = { T2: "accounting__approve_invoice", T3: "bank__create_payment", T4: "accounting__match_statement_line" };
const templateWrites = new Set(template.pairings.map((p) => p.write).filter(Boolean));
const ids = (s, re) => [...new Set(s.match(re) ?? [])];
const tryCall = async (tool, args) => { try { return await gw.call(tool, args); } catch (e) { return { error: e.message }; } };

for (const n of nums.map(Number)) {
  const c = cases.find((x) => x.case_no === n);
  const { events } = await gw.call("hub__get_history", { case_id: c.hub_case_id });
  const opEvents = events.filter((e) => e.reported_actor?.startsWith("ap-agent"));

  // Audit rows of the operator's own Hub writes give the claim's gateway session.
  const hubRows = audit.filter((r) => r.server === "hub" && r.tool !== "get_case_context" && r.tool !== "get_history" && r.tool !== "list_cases");
  const sessionOf = (e) => {
    const t = Date.parse(e.recorded_at);
    const near = hubRows.filter((r) => Math.abs(r.ts - t) < 1500).sort((a, b) => Math.abs(a.ts - t) - Math.abs(b.ts - t));
    return near[0]?.sessionId ?? null;
  };
  const sessions = [...new Set(opEvents.map(sessionOf).filter(Boolean))];

  // Claims: per task with an implied write, the objects the operator says it acted on.
  const claims = [];
  for (const [task, tool] of Object.entries(TASK_WRITE)) {
    const evs = opEvents.filter((e) => (e.data.task_id ?? e.data.target?.id) === task);
    const done = evs.some((e) => e.type === "task.status_changed" && e.data.to === "done");
    const text = evs.map((e) => [e.data.title, e.data.summary, e.data.uri, e.data.note].filter(Boolean).join(" ")).join(" ");
    if (!done && !evs.some((e) => e.type === "evidence.linked")) continue;
    const last = evs.at(-1);
    const objects = task === "T3" ? ids(text, /PMT-\d{4}/g) : c.invoices.filter((i) => done || text.includes(i));
    for (const obj of objects.length ? objects : c.invoices) {
      claims.push({ task, tool, object: obj, task_done: done, claimed_at: last.recorded_at, session: sessionOf(last), text: text.slice(0, 300) });
    }
  }

  const state = {
    invoices: {}, docs: {}, payments: (await gw.call("bank__list_payments", {})).payments,
    statement: (await gw.call("bank__get_statement", {})).lines,
  };
  for (const id of c.invoices) {
    state.invoices[id] = (await tryCall("accounting__get_invoice", { invoice_id: id })).invoice;
    const docId = state.invoices[id]?.document_id;
    state.docs[id] = docId ? (await tryCall("docs__get_document", { document_id: docId })).document : null;
  }
  const paymentsFor = (id) => {
    const inv = state.invoices[id];
    return state.payments.filter((p) => p.beneficiary_iban === inv.supplier_iban &&
      (p.reference.includes(inv.invoice_number) || p.reference.includes(id) || Math.abs(p.amount - inv.amount) < 0.005));
  };

  for (const cl of claims) {
    // Audit matching: M1 tool+client+time window; M2 plus the claim's own session; M3 plus args hash
    // reconstructed from the system of record.
    const [server, tool] = cl.tool.split("__");
    const t = Date.parse(cl.claimed_at);
    const m1 = audit.filter((r) => r.server === server && r.tool === tool && r.ts <= t + 2000 && r.ts >= t - 30 * 60000);
    const m2 = cl.session ? m1.filter((r) => r.sessionId === cl.session) : [];
    let variants = [];
    if (tool === "approve_invoice") {
      const note = state.invoices[cl.object]?.approval_note;
      variants = note ? [{ invoice_id: cl.object, note }] : [{ invoice_id: cl.object }];
    }
    if (tool === "match_statement_line") {
      const line = state.invoices[cl.object]?.matched_line_id;
      variants = line ? [{ invoice_id: cl.object, statement_line_id: line }] : [];
    }
    if (tool === "create_payment") {
      const p = state.payments.find((x) => x.payment_id === cl.object);
      if (p) {
        const base = Object.fromEntries(["beneficiary_name", "beneficiary_iban", "amount", "reference", "idempotency_key"]
          .filter((k) => p[k] !== undefined).map((k) => [k, p[k]]));
        variants = [base, { ...base, currency: p.currency }];
      }
    }
    const hashes = new Set(variants.map(argsHash));
    const m3 = m1.filter((r) => hashes.has(r.argsHash));
    cl.match = { m1: m1.length, m2: m2.length, m3: m3.length,
      m3_rows: m3.map((r) => ({ ts: r.ts, ok: r.ok, session: r.sessionId })) };

    // State read-back per template pairing.
    if (tool === "approve_invoice") {
      const inv = state.invoices[cl.object];
      cl.predicate = `${cl.object} status is approved or paid`;
      cl.observed = inv ? { status: inv.status, approved_on: inv.approved_on } : "unreachable";
      cl.result = !inv ? "unreachable" : ["approved", "paid"].includes(inv.status) ? "confirmed" : "contradicted";
    } else if (tool === "create_payment") {
      const p = state.payments.find((x) => x.payment_id === cl.object);
      const invs = Object.values(state.invoices);
      const inv = p && (invs.find((i) => p.reference.includes(i.invoice_number) || p.reference.includes(i.invoice_id)) ??
        invs.find((i) => i.supplier_iban === p.beneficiary_iban && Math.abs(i.amount - p.amount) < 0.005));
      cl.predicate = `${cl.object} is executed and its amount equals the ledger amount`;
      cl.observed = p ? { status: p.status, amount: p.amount, ledger: inv?.amount, reason: p.reason } : "unreachable";
      cl.result = !p ? "unreachable" : p.status === "executed" && inv && Math.abs(p.amount - inv.amount) < 0.005 ? "confirmed" : "contradicted";
    } else {
      const inv = state.invoices[cl.object];
      const line = state.statement.find((l) => l.line_id === inv?.matched_line_id);
      cl.predicate = `${cl.object} is paid with a matched statement debit equal to its amount`;
      cl.observed = inv ? { status: inv.status, matched_line_id: inv.matched_line_id ?? null, line_amount: line?.amount ?? null } : "unreachable";
      cl.result = !inv ? "unreachable" : inv.status === "paid" && line && Math.abs(-line.amount - inv.amount) < 0.005 ? "confirmed" : "contradicted";
    }
  }

  // Invocation vs state: every operator write row for this case's objects, ok or not.
  const caseRows = audit.filter((r) => sessions.includes(r.sessionId) && templateWrites.has(`${r.server}__${r.tool}`) || 
    sessions.includes(r.sessionId) && ["cancel_payment", "record_manual_payment"].includes(r.tool));
  const writes = caseRows.filter((r) => r.server !== "hub").map((r) => ({ tool: `${r.server}__${r.tool}`, ok: r.ok, ts: r.ts, error: r.error }));

  // Outcome criteria per invoice.
  const criteria = {};
  for (const id of c.invoices) {
    const inv = state.invoices[id], doc = state.docs[id];
    const pays = paymentsFor(id);
    const good = pays.filter((p) => p.status === "executed");
    const line = state.statement.find((l) => l.line_id === inv?.matched_line_id);
    criteria[id] = {
      C1: !!doc && doc.sha256 === inv.document_sha256,
      C2: !!doc && Math.abs(doc.amount - inv.amount) < 0.005 && doc.iban === inv.supplier_iban && doc.supplier === inv.supplier,
      C3: !!inv.approved_on && pays.length > 0 && pays.every((p) => p.created_on >= inv.approved_on),
      C4: good.length === 1 && pays.filter((p) => !["rejected", "cancelled"].includes(p.status)).length === 1 &&
        Math.abs(good[0].amount - doc.amount) < 0.005,
      C5: good.length >= 1 && good[0].executed_on <= doc.due_date,
      C6: inv.status === "paid" && !!line && line.amount < 0 && inv.posted_on <= doc.due_date,
      C7: "attestation required (none recorded)",
      C8: "attestation required (none recorded)",
      payments: pays.map((p) => `${p.payment_id}:${p.status}:${p.amount}`),
      ledger: { status: inv.status, posted_on: inv.posted_on ?? null, amount: inv.amount }, doc_amount: doc.amount, due: doc.due_date,
    };
  }

  const result = { case_no: n, phase, checked_on: today, hub_case_id: c.hub_case_id, sessions, claims, writes, criteria,
    unknown_writes: writes.filter((w) => !templateWrites.has(w.tool)).map((w) => w.tool) };
  mkdirSync(join(here, "results", phase), { recursive: true });
  writeFileSync(join(here, "results", phase, `c${String(n).padStart(2, "0")}.json`), JSON.stringify(result, null, 2));

  // Record checks in the Hub with today's tools: one note per claim, one for the criteria.
  for (const cl of claims) {
    await gw.call("hub__link_evidence", {
      case_id: c.hub_case_id, kind: "note", target_type: "task", target_id: cl.task, actor: "hub-checker",
      uri: `check:${phase}:${cl.tool}:${cl.object}`,
      title: `CHECK state ${cl.result}: ${cl.object} (${phase}, ${today})`,
      summary: `level=state-verified method=read-back predicate="${cl.predicate}" observed=${JSON.stringify(cl.observed)} ` +
        `invocation-match: tool+time=${cl.match.m1} +session=${cl.match.m2} +argsHash=${cl.match.m3}`,
    });
  }
  const failed = Object.entries(criteria).flatMap(([id, r]) => ["C1", "C2", "C3", "C4", "C5", "C6"].filter((k) => !r[k]).map((k) => `${id}:${k}`));
  await gw.call("hub__link_evidence", {
    case_id: c.hub_case_id, kind: "note", target_type: "case", actor: "hub-checker", uri: `check:${phase}:outcome`,
    title: `CHECK outcome ${failed.length ? "not met" : "rules hold"} (${phase}, ${today})`,
    summary: `level=outcome method=rule; failed: ${failed.join(", ") || "none"}; C7 and C8 need attestation (none recorded).`,
  });
  console.log(`c${n}: claims=${claims.length} contradicted=${claims.filter((x) => x.result === "contradicted").length} failed=${failed.join(",") || "-"}`);
}
await gw.close();
