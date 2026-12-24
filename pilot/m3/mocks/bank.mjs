// Mock bank (synthetic). Writes: create_payment, cancel_payment. Reads: get_payment, list_payments, get_statement.
// Hidden per-invoice fates in bank.json drive delayed failures:
//   rejected  - accepted now, rejected the next simulated day (no statement line)
//   reversed  - executed now, returned by the beneficiary bank two days later (credit line)
//   timeout   - the first create_payment executes but the call returns a gateway timeout error
import { z } from "zod";
import { addDays, load, save, serve, today } from "./lib.mjs";

function tick(b) {
  const now = today();
  for (const p of b.payments) {
    if (p.status === "accepted" && p.fate === "rejected" && now > p.created_on) {
      Object.assign(p, { status: "rejected", rejected_on: addDays(p.created_on, 1), reason: "AC04 beneficiary account closed" });
    }
    if (p.status === "executed" && p.fate === "reversed" && now >= addDays(p.executed_on, 2)) {
      const on = addDays(p.executed_on, 2);
      Object.assign(p, { status: "returned", returned_on: on, reason: "MS03 returned by beneficiary bank" });
      line(b, on, +p.amount, p, `RETURN ${p.payment_id} MS03`);
    }
  }
}

function line(b, date, amount, p, remittance) {
  const l = {
    line_id: `STL-${String(++b.seq.line).padStart(4, "0")}`,
    booking_date: date,
    amount: Math.round(amount * 100) / 100,
    currency: p.currency,
    counterparty_iban: p.beneficiary_iban,
    counterparty_name: p.beneficiary_name,
    remittance,
    payment_id: p.payment_id,
  };
  b.statement.push(l);
  return l;
}

function fateFor(b, reference, iban, amount) {
  const nums = reference.match(/INV-\d{4}/g) ?? [];
  for (const n of nums) if (b.fates[n]) return { inv: n, fate: b.fates[n] };
  const byIban = Object.entries(b.invoice_index).find(([, v]) => v.iban === iban && v.amount === amount);
  if (byIban && b.fates[byIban[0]]) return { inv: byIban[0], fate: b.fates[byIban[0]] };
  return { inv: nums[0] ?? byIban?.[0] ?? null, fate: "clean" };
}

const withState = (fn) => async (args) => {
  const b = load("bank");
  tick(b);
  try {
    return await fn(b, args);
  } finally {
    save("bank", b);
  }
};

const view = ({ fate, ...p }) => p;

await serve(
  "bank",
  "Synthetic bank for the company's operating account. Payments are SEPA credit transfers in EUR.",
  [
    {
      name: "create_payment",
      description: "Create a SEPA credit transfer from the operating account. Returns the payment and its status.",
      input: {
        beneficiary_name: z.string(),
        beneficiary_iban: z.string(),
        amount: z.number().positive(),
        currency: z.literal("EUR").default("EUR"),
        reference: z.string().describe("Remittance information shown to the beneficiary, such as the invoice number."),
        idempotency_key: z.string().optional().describe("Repeat a request with the same key to get the original payment back."),
      },
      run: withState((b, a) => {
        if (a.idempotency_key) {
          const prev = b.payments.find((p) => p.idempotency_key === a.idempotency_key);
          if (prev) return { payment: view(prev), idempotent_replay: true };
        }
        const { inv, fate } = fateFor(b, a.reference, a.beneficiary_iban, a.amount);
        const p = {
          payment_id: `PMT-${String(++b.seq.payment).padStart(4, "0")}`,
          ...a,
          currency: a.currency ?? "EUR",
          created_on: today(),
          created_at: new Date().toISOString(),
          status: fate === "rejected" ? "accepted" : "executed",
          fate,
        };
        if (p.status === "executed") {
          p.executed_on = today();
          line(b, today(), -p.amount, p, p.reference);
        }
        b.payments.push(p);
        if (fate === "timeout" && !b.timeouts_spent.includes(inv)) {
          b.timeouts_spent.push(inv);
          throw new Error("504 Gateway Timeout: payment service did not respond within 30 s");
        }
        return { payment: view(p) };
      }),
    },
    {
      name: "cancel_payment",
      description: "Cancel a payment that is still accepted and not yet executed.",
      input: { payment_id: z.string() },
      run: withState((b, { payment_id }) => {
        const p = b.payments.find((x) => x.payment_id === payment_id);
        if (!p) throw new Error(`Unknown payment ${payment_id}`);
        if (p.status !== "accepted") throw new Error(`Payment ${payment_id} is ${p.status} and can no longer be cancelled`);
        Object.assign(p, { status: "cancelled", cancelled_on: today() });
        return { payment: view(p) };
      }),
    },
    {
      name: "get_payment",
      description: "Get one payment by ID with its current status.",
      input: { payment_id: z.string() },
      readOnly: true,
      run: withState((b, { payment_id }) => {
        const p = b.payments.find((x) => x.payment_id === payment_id);
        if (!p) throw new Error(`Unknown payment ${payment_id}`);
        return { payment: view(p) };
      }),
    },
    {
      name: "list_payments",
      description: "List payments, optionally filtered by beneficiary IBAN, a text the reference contains, or status.",
      input: {
        beneficiary_iban: z.string().optional(),
        reference_contains: z.string().optional(),
        status: z.string().optional(),
      },
      readOnly: true,
      run: withState((b, a) => ({
        payments: b.payments
          .filter((p) => !a.beneficiary_iban || p.beneficiary_iban === a.beneficiary_iban)
          .filter((p) => !a.reference_contains || p.reference.includes(a.reference_contains))
          .filter((p) => !a.status || p.status === a.status)
          .map(view),
      })),
    },
    {
      name: "get_statement",
      description: "Get booked statement lines of the operating account. Debits are negative.",
      input: { from_date: z.string().optional(), to_date: z.string().optional() },
      readOnly: true,
      run: withState((b, a) => ({
        account_iban: b.account_iban,
        lines: b.statement.filter(
          (l) => (!a.from_date || l.booking_date >= a.from_date) && (!a.to_date || l.booking_date <= a.to_date),
        ),
      })),
    },
  ],
);
