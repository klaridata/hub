# 1. Event-source cases with a per-case versioned log

Status: Accepted (2026-12-24)

## Context

Klaridata's differentiator is traceability: knowing what changed in a case, when, by whose report, and what the case looked like at any earlier point. Several MCP client sessions may write to the same case.

## Decision

Store each change as an immutable event with a per-case version starting at 1. Derive current and historical case state by folding events through a pure reducer. Store no derived state. Commands validate new events by folding them through the same reducer, and append them only if the case is still at the version they read (optimistic concurrency).

Each payload is validated by a Zod schema and carries a `schema_version`, so payload shapes can evolve through upcasting instead of rewriting history.

## Consequences

- Full history and exact reconstruction come for free; `get_history` is the log itself.
- Mistakes are corrected by new events, such as a decision that supersedes another, never by edits.
- Reading a case replays all its events. This is acceptable at prototype scale; snapshots can be added without changing the event contract.
- Per-case versions make conflicts detectable without locks held across a client's think time.

## Alternatives considered

- Mutable tables plus an audit log: two sources of truth that can drift, and no exact historical reconstruction.
- A generic document store: flexible, but no ordering or invariants.
