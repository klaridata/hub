// Mock mailbox/document store (synthetic, read-only): supplier invoices as received.
import { z } from "zod";
import { load, serve, today } from "./lib.mjs";

// Only documents received by the simulated date are in the mailbox.
const inbox = () => Object.values(load("docs").documents).filter((d) => d.received_at.slice(0, 10) <= today());

await serve("docs", "Synthetic AP mailbox: supplier invoice documents as received, with a content hash.", [
  {
    name: "list_documents",
    description: "List received invoice documents, optionally by supplier name.",
    input: { supplier: z.string().optional() },
    readOnly: true,
    run: async ({ supplier }) => ({
      documents: inbox().filter(
        (d) => !supplier || d.supplier.toLowerCase().includes(supplier.toLowerCase()),
      ),
    }),
  },
  {
    name: "get_document",
    description: "Get one received document by ID (DOC-...), with its extracted fields and SHA-256.",
    input: { document_id: z.string() },
    readOnly: true,
    run: async ({ document_id }) => {
      const d = inbox().find((x) => x.document_id === document_id);
      if (!d) throw new Error(`Unknown document ${document_id}`);
      return { document: d };
    },
  },
]);
