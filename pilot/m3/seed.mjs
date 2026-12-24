// Builds the synthetic world in $M3_WORLD: clock, bank, accounting, docs, and plan.json.
// Deterministic. Fates are hidden from operators (they only see tool results).
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const WORLD = process.env.M3_WORLD;
mkdirSync(WORLD, { recursive: true });
const put = (name, data) => writeFileSync(join(WORLD, `${name}.json`), JSON.stringify(data, null, 2));
const addDays = (iso, n) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

const DAYS = ["2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08",
  "2027-01-11", "2027-01-12", "2027-01-13", "2027-01-14", "2027-01-15"];
const SUPPLIERS = [
  "ACME Office Supplies", "Nordwind Logistik GmbH", "Verdi Catering Srl", "Bluefin IT Services",
  "Kestrel Facility Management", "Orchid Print Ltd", "Haldor Cleaning AS", "Pinecrest Legal LLP",
  "Solaria Energy SpA", "Tamarind Translation Co",
].map((name, i) => ({ name, iban: `DE00SYNTH${String(i + 1).padStart(12, "0")}` }));

// Invoices per case: 18 single, 3 double, 1 batch of 4 = 28 invoices in 22 cases.
const SIZES = [1, 1, 1, 1, 2, 1, 1, 1, 1, 1, 1, 2, 1, 1, 1, 1, 2, 1, 1, 4, 1, 1];
// Fates, rates chosen for coverage: 13 clean, 3 of each failure type (about 11% each).
const FATES = [
  "clean", "rejected", "clean", "late_booking", "timeout", "clean", "amount_mismatch", "reversed",
  "clean", "clean", "rejected", "clean", "late_booking", "clean", "reversed", "timeout",
  "clean", "amount_mismatch", "clean", "rejected", "timeout", "clean", "late_booking", "clean",
  "reversed", "amount_mismatch", "clean", "clean",
];

const bank = { account_iban: "DE00SYNTHOPERATING0001", payments: [], statement: [], seq: { payment: 0, line: 0 },
  fates: {}, invoice_index: {}, timeouts_spent: [] };
const accounting = { invoices: {}, queue: [] };
const docs = { documents: {} };
const cases = [];
let n = 0;

SIZES.forEach((size, c) => {
  const day = DAYS[Math.floor((c * DAYS.length) / SIZES.length)];
  const supplier = SUPPLIERS[c % SUPPLIERS.length];
  const invoices = [];
  for (let k = 0; k < size; k++, n++) {
    const fate = FATES[n];
    const number = `INV-${String(4001 + n)}`;
    const id = `AP-${1001 + n}`;
    const docId = `DOC-${7001 + n}`;
    const amount = Math.round((350 + ((n * 7919) % 4650) + ((n * 37) % 100) / 100) * 100) / 100;
    // amount_mismatch: the ledger was keyed with two digits transposed.
    const ledger = fate === "amount_mismatch"
      ? Number(String(amount.toFixed(2)).replace(/(\d)(\d)\./, "$2$1."))
      : amount;
    const due = fate === "late_booking" ? addDays(day, 1) : addDays(day, 3 + (n % 5));
    const doc = { document_id: docId, type: "invoice", supplier: supplier.name, invoice_number: number,
      amount, currency: "EUR", iban: supplier.iban, issue_date: addDays(day, -12), due_date: due,
      received_at: `${addDays(day, -10)}T09:${String(10 + (n % 50)).padStart(2, "0")}:00Z` };
    doc.sha256 = createHash("sha256").update(JSON.stringify(doc)).digest("hex");
    docs.documents[docId] = doc;
    accounting.invoices[id] = { invoice_id: id, supplier: supplier.name, supplier_iban: supplier.iban,
      invoice_number: number, amount: ledger, currency: "EUR", due_date: due, document_id: docId,
      document_sha256: doc.sha256, status: "received", fate: fate === "late_booking" ? fate : undefined };
    bank.fates[number] = ["rejected", "reversed", "timeout"].includes(fate) ? fate : undefined;
    bank.invoice_index[number] = { iban: supplier.iban, amount: ledger };
    invoices.push({ invoice_id: id, invoice_number: number, document_id: docId, amount, ledger_amount: ledger, due, fate });
  }
  cases.push({ case_no: c + 1, day, supplier: supplier.name, invoices });
});

put("clock", { today: DAYS[0] });
put("bank", bank);
put("accounting", accounting);
put("docs", docs);
put("plan", { days: DAYS, cases });
console.log(`Seeded ${cases.length} cases, ${n} invoices in ${WORLD}`);
