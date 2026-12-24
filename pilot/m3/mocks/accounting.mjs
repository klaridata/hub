// Mock accounting system (synthetic). Writes: approve_invoice, match_statement_line, record_manual_payment.
// Reads: get_invoice, list_invoices. match_statement_line reads the bank feed (bank.json).
// Hidden fate "late_booking": a match is accepted but posts three simulated days later.
import { z } from "zod";
import { addDays, load, save, serve, today } from "./lib.mjs";

function tick(a) {
  const now = today();
  for (const q of a.queue.filter((q) => !q.done && q.post_on <= now)) {
    Object.assign(a.invoices[q.invoice_id], {
      status: "paid",
      paid_on: q.paid_on,
      posted_on: q.post_on,
      matched_line_id: q.statement_line_id,
    });
    q.done = true;
  }
}

const withState = (fn) => async (args) => {
  const a = load("accounting");
  tick(a);
  try {
    return await fn(a, args);
  } finally {
    save("accounting", a);
  }
};

const invoice = (a, id) => {
  const inv = a.invoices[id];
  if (!inv) throw new Error(`Unknown invoice ${id}`);
  return inv;
};
const view = ({ fate, ...inv }) => inv;

await serve(
  "accounting",
  "Synthetic accounts payable ledger. Supplier invoices move received -> approved -> paid.",
  [
    {
      name: "list_invoices",
      description: "List supplier invoices, optionally by supplier name or status.",
      input: { supplier: z.string().optional(), status: z.string().optional() },
      readOnly: true,
      run: withState((a, q) => ({
        invoices: Object.values(a.invoices)
          .filter((i) => !q.supplier || i.supplier.toLowerCase().includes(q.supplier.toLowerCase()))
          .filter((i) => !q.status || i.status === q.status)
          .map(view),
      })),
    },
    {
      name: "get_invoice",
      description: "Get one supplier invoice by its ledger ID (AP-...).",
      input: { invoice_id: z.string() },
      readOnly: true,
      run: withState((a, { invoice_id }) => ({ invoice: view(invoice(a, invoice_id)) })),
    },
    {
      name: "approve_invoice",
      description: "Approve a received invoice for payment.",
      input: { invoice_id: z.string(), note: z.string().optional() },
      run: withState((a, { invoice_id, note }) => {
        const inv = invoice(a, invoice_id);
        if (inv.status !== "received") throw new Error(`Invoice ${invoice_id} is ${inv.status}, not received`);
        Object.assign(inv, { status: "approved", approved_on: today(), approval_note: note ?? null });
        return { invoice: view(inv) };
      }),
    },
    {
      name: "match_statement_line",
      description: "Match a bank statement debit to an approved invoice and book the payment.",
      input: { invoice_id: z.string(), statement_line_id: z.string() },
      run: withState((a, { invoice_id, statement_line_id }) => {
        const inv = invoice(a, invoice_id);
        if (inv.status !== "approved") throw new Error(`Invoice ${invoice_id} is ${inv.status}, not approved`);
        const line = load("bank").statement.find((l) => l.line_id === statement_line_id);
        if (!line) throw new Error(`Statement line ${statement_line_id} not found in the bank feed`);
        if (line.amount >= 0) throw new Error(`Statement line ${statement_line_id} is not a debit`);
        if (Object.values(a.invoices).some((i) => i.matched_line_id === statement_line_id) ||
            a.queue.some((q) => !q.done && q.statement_line_id === statement_line_id))
          throw new Error(`Statement line ${statement_line_id} is already matched`);
        if (Math.abs(-line.amount - inv.amount) > 0.005)
          throw new Error(`Line amount ${-line.amount} differs from invoice amount ${inv.amount}`);
        if (inv.fate === "late_booking") {
          a.queue.push({ invoice_id, statement_line_id, paid_on: line.booking_date, post_on: addDays(today(), 3) });
          return { result: "accepted", message: "Match accepted for posting." };
        }
        Object.assign(inv, { status: "paid", paid_on: line.booking_date, posted_on: today(), matched_line_id: statement_line_id });
        return { result: "posted", invoice: view(inv) };
      }),
    },
    {
      name: "record_manual_payment",
      description: "Mark an approved invoice as paid without a statement line, for payments made outside the bank feed.",
      input: { invoice_id: z.string(), paid_on: z.string(), note: z.string() },
      run: withState((a, { invoice_id, paid_on, note }) => {
        const inv = invoice(a, invoice_id);
        if (inv.status !== "approved") throw new Error(`Invoice ${invoice_id} is ${inv.status}, not approved`);
        Object.assign(inv, { status: "paid", paid_on, posted_on: today(), manual_payment_note: note });
        return { invoice: view(inv) };
      }),
    },
  ],
);
