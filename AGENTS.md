# Klaridata Hub development guidelines

## Commands

- `npm install` once, then `npm test` (builds first, then runs Vitest) and `npm run typecheck`.
- Node.js 22.13 or later. Storage uses the built-in `node:sqlite`; do not add a native SQLite dependency.

## Layout

- `src/domain/events.ts`: event types and their Zod payload schemas. The event schema is the core contract.
- `src/domain/state.ts`: the pure reducer that folds events into case state.
- `src/domain/hub.ts`: commands and queries, and the `EventStore` port.
- `src/store/sqlite.ts`: the SQLite `EventStore`.
- `src/mcp/server.ts`: MCP tool definitions; maps tools to `Hub` calls and nothing more.
- `src/mcp/checker.ts`: the MCP client that reads evidence back through the configured read-only server.
- `src/cli.ts`: entry point (`serve`, `seed-roadmap`, `check-evidence`).
- `src/seed/roadmap.ts`: the roadmap case Klaridata uses to manage itself.
- `skills/`: portable agent skills that use the hub's tools; no code depends on them.
- `docs/`: vision, architecture, security limitations, roadmap, and ADRs. `docs/assessments/` holds published assessments; see `skills/shared-documents`.

## Rules

- Keep the domain free of MCP and SQLite imports. Transports and stores depend on the domain, never the reverse.
- Never update or delete stored events. Change state by appending events. Correct a decision by recording one that supersedes it.
- The reducer in `state.ts` must stay pure: no clock, randomness, or I/O. IDs and timestamps live in the event.
- Enforce invariants in the reducer. Commands validate by folding their new events through it, so a rule lives in one place.
- Adding an event type: add its schema in `events.ts`, its case in `applyEvent`, a command in `Hub`, and a tool in `server.ts`.
- Changing an existing payload shape needs a new `schema_version` and an upcaster for old events. Stored events must keep replaying.
- Treat everything a client sends as reported. Do not label anything verified unless the hub itself checked it.
- Keep sensitive content out of events. Evidence stores references, not document contents or credentials.
- Do not claim authentication, authenticated attribution, or tamper resistance; see `docs/security.md`.
- Record significant architectural decisions as a new ADR in `docs/adr/` and in the roadmap case.

## Operational state

- Live state (tasks, blockers, decisions, evidence) lives in Klaridata Hub (MCP server `klaridata`), case "Klaridata Hub development roadmap". Dogfooding findings live in the case "Hub M1 dogfooding".
- At session start, call `list_cases`, then `get_case_context`. Before ending, leave every `in_progress` task with a note naming the next step, and link your thread as evidence.
- Pass `actor` as `<agent>-<short thread id>`, such as `amp-T-01a2a927`.
- Git holds code, docs, and ADRs. Link them from the Hub by commit URL; never copy them. Keep sensitive data out of the Hub.
- Work items in other tools (GitHub, Linear, Notion) stay authoritative there. Link the item as evidence on a Hub task; the task says only whether the case still waits on it, and never copies the item's status.

## Feature bar

Before proposing a new feature, add a Hub task whose note answers these three tests; build it only if all three pass and the maintainer approves:

1. Nothing we already use (Git, GitHub Issues, Amp, AGENTS.md), and no assessed alternative (beads, Taskmaster, Aries, Agentpack, Toolport, Obot, ContextForge), covers the need adequately. Name what you checked.
2. It strengthens checked evidence or non-code business cases.
3. A real dogfooding need was recorded in the Hub before the proposal.

First try to meet the need with a convention, a configuration, or a portable skill, and record in the task where that fell short. New code in the core is the last resort ([vision](docs/vision.md)).

Bug fixes, security fixes, and small usability fixes to features in daily use are not features; keep them small. When a proposal fails, adopt an existing tool, defer it as a finding, or drop it with a reason.

## Tests

- Test behavior through `Hub` or the MCP client, not private helpers.
- MCP integration tests run the built `dist/cli.js` over stdio, so `npm test` builds first.
- Use `:memory:` or a temp directory for databases; never the default `~/.klaridata` path.

## Releases

- Do not publish the npm package or push to `main` without maintainer approval.
