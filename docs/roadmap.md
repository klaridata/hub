# Roadmap

Klaridata manages its own roadmap as a case. Run `node dist/cli.js seed-roadmap` to create it, then read it through any MCP client with `get_case_context`. This file lists the milestones and their goals. Live status, such as which milestone is in progress, lives only in the case; `src/seed/roadmap.ts` creates its starting point.

| Milestone | Goal |
| --- | --- |
| M1: Local operational context server | Persistent cases, tasks, append-only versioned events, historical reconstruction, decisions, and evidence over a local MCP server. |
| M2: Language-agnostic connector interface | Connectors in any language expose existing automations, portals, and APIs out of process; each invocation is recorded as an event. |
| M3: Verified evidence | Verifiers check evidence independently, such as resolving a commit or hashing a document, and record verified evidence distinct from reported claims. |
| M4: Authenticated actor attribution | Clients authenticate, and events record verified identities instead of reported names. |
| M5: Tamper-evident log and pluggable storage | Hash-chained events make edits detectable; storage backends beyond SQLite. |
| M6: Credential broker integration | Connectors use existing secret stores so credentials never cross the model boundary. |
| M7: Remote MCP transport | Streamable HTTP with authentication for shared team use. |

Explicitly out of scope until a milestone needs them: a frontend, generic browser automation, and a workflow engine.
