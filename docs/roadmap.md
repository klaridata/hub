# Roadmap

Klaridata manages its own roadmap as a case. Run `node dist/cli.js seed-roadmap` to create it, then read it through any MCP client with `get_case_context`. The [vision](vision.md) says what the milestones work toward. This file lists the milestones and their goals. Live status, such as which milestone is in progress, lives only in the case; `src/seed/roadmap.ts` creates its starting point.

| Milestone | Goal |
| --- | --- |
| M1: Local operational context server | Persistent cases, tasks, append-only versioned events, historical reconstruction, decisions, and evidence over a local MCP server. |
| M2: Language-agnostic connector interface | Existing automations, portals, and APIs are reached as ordinary MCP servers behind existing gateways. The hub has no connector runtime; it records and checks the work on cases. |
| M3: Verified evidence | Verifiers check evidence independently, such as resolving a commit or hashing a document, and record verified evidence distinct from reported claims. |
| M4: Authenticated actor attribution | Clients authenticate, and events record verified identities instead of reported names. |
| M5: Tamper-evident log and pluggable storage | Hash-chained events make edits detectable; storage backends beyond SQLite. |
| M6: Credential broker integration | Gateways and existing secret stores hold credentials, which never enter the hub or cross the model boundary. |
| M7: Remote MCP transport | Streamable HTTP with authentication for shared team use. |

M4 and M7 together are the step from one person's agents to people and agents sharing cases: a shared hub needs both a remote transport and identities it can trust. The lab's [task server](https://github.com/klaridata/lab/tree/main/beads) provides both outside the hub, with agentgateway and Rauthy in front of beads and an unmodified hub; the hub itself still has neither.

Explicitly out of scope until a milestone needs them: a general frontend, generic browser automation, a workflow engine, and running actions. One kind of gating is in scope: approving or rejecting beads gates with a passkey in the lab, decided by the maintainer on 2026-12-27. It is frozen at what exists plus [lab PR #26](https://github.com/klaridata/lab/pull/26) once its review fixes are in; after that, bug and security fixes only. See the [vision](vision.md).
