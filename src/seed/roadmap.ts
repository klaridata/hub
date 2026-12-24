import type { Hub } from "../domain/hub.js";

export const ROADMAP_TITLE = "Klaridata Hub development roadmap";
// Evidence links to the documents at a fixed commit so they cannot drift (ADR 0005).
// Move it forward when the seed starts describing newer versions of these documents.
const REPO = "https://github.com/klaridata/hub/blob/f55e666b9dec5ccb44c4dff45cf6fdae3e6a680c";
const ACTOR = "seed-roadmap";

const MILESTONES: { title: string; description: string; status?: "in_progress" }[] = [
  {
    title: "M1: Local operational context server",
    description:
      "Local MCP server with persistent cases, tasks, append-only versioned events, historical " +
      "reconstruction, decisions, and evidence references, backed by SQLite.",
    status: "in_progress",
  },
  {
    title: "M2: Language-agnostic connector interface",
    description:
      "Let connectors written in any language expose existing automations, portals, and APIs to the hub " +
      "out of process, and record each invocation as an event.",
  },
  {
    title: "M3: Verified evidence",
    description:
      "Add verifiers that check evidence independently, such as resolving a commit in Git or hashing a " +
      "document, and record the result as verified evidence distinct from reported claims.",
  },
  {
    title: "M4: Authenticated actor attribution",
    description: "Authenticate clients and attribute events to verified identities instead of reported names.",
  },
  {
    title: "M5: Tamper-evident log and pluggable storage",
    description: "Hash-chain events so edits are detectable, and support storage backends beyond SQLite.",
  },
  {
    title: "M6: Credential broker integration",
    description:
      "Use existing secret stores so connectors act with credentials that never cross the model boundary.",
  },
  {
    title: "M7: Remote MCP transport",
    description: "Serve the hub over Streamable HTTP with authentication, for shared team use.",
  },
];

const DECISIONS: { title: string; rationale: string; alternatives: string[]; adr: string }[] = [
  {
    title: "Event-source cases with a per-case versioned log",
    rationale:
      "Every change is an immutable event with a per-case version. Current and historical state are " +
      "derived by a pure fold over events, which gives traceability and deterministic replay.",
    alternatives: ["Mutable tables with an audit log", "Generic document store"],
    adr: "docs/adr/0001-event-sourced-cases.md",
  },
  {
    title: "Use SQLite through node:sqlite behind an EventStore port",
    rationale:
      "One local file, no native build step, and safe concurrent access from several MCP client " +
      "processes. The domain depends only on the EventStore interface.",
    alternatives: ["better-sqlite3", "PostgreSQL", "JSON files"],
    adr: "docs/adr/0002-sqlite-event-store.md",
  },
  {
    title: "Keep MCP transport separate from domain logic",
    rationale:
      "The domain has no MCP imports, so other transports and connectors can reuse it. Milestone 1 ships stdio only.",
    alternatives: ["Implement logic inside MCP tool handlers"],
    adr: "docs/adr/0003-transport-separation.md",
  },
  {
    title: "Label all client input as reported",
    rationale:
      "Actor names and evidence are client assertions. Storing them as reported keeps room for " +
      "independently verified evidence later without overstating trust now.",
    alternatives: ["Treat client input as trusted"],
    adr: "docs/adr/0004-reported-vs-verified.md",
  },
  {
    title: "Git stays authoritative for code, specifications, and ADRs",
    rationale:
      "The hub holds operational state and links to artifacts in Git instead of copying them, so there is one source of truth for each.",
    alternatives: ["Store specifications and ADRs inside the hub"],
    adr: "docs/adr/0005-git-authoritative.md",
  },
];

/** Creates the roadmap case unless a case with its title exists. */
export function seedRoadmap(hub: Hub): { case_id: string; created: boolean } {
  const existing = hub.listCases().find((c) => c.title === ROADMAP_TITLE);
  if (existing) return { case_id: existing.case_id, created: false };

  const opts = { actor: ACTOR };
  const { case_id } = hub.createCase(
    {
      title: ROADMAP_TITLE,
      objective:
        "Build an open-source, provider-independent integration and operational context hub that connects " +
        "AI clients to existing automations, secured portals, APIs, and private data, with unified " +
        "traceability as the foundation for persistent operational context.",
      description:
        "Klaridata complements AI providers rather than competing with them. Git is authoritative for code, " +
        "specifications, and ADRs; this case holds operational state and links to them.",
    },
    opts,
  );
  hub.linkEvidence(
    case_id,
    { kind: "url", uri: `${REPO}/docs/roadmap.md`, title: "Roadmap", target_type: "case" },
    opts,
  );
  for (const m of MILESTONES) {
    const { task_id } = hub.addTask(case_id, { title: m.title, description: m.description }, opts);
    if (m.status) hub.setTaskStatus(case_id, { task_id, status: m.status }, opts);
  }
  for (const d of DECISIONS) {
    const { decision_id } = hub.recordDecision(
      case_id,
      { title: d.title, rationale: d.rationale, alternatives: d.alternatives },
      opts,
    );
    hub.linkEvidence(
      case_id,
      { kind: "url", uri: `${REPO}/${d.adr}`, title: `ADR: ${d.title}`, target_type: "decision", target_id: decision_id },
      opts,
    );
  }
  return { case_id, created: true };
}
