# 2. Use SQLite through node:sqlite behind an EventStore port

Status: Accepted (2026-12-24)

## Context

Milestone 1 is local. Each MCP client launches its own server process, so several processes may share one database. Storage backends should stay replaceable.

## Decision

Store events in one SQLite file using Node's built-in `node:sqlite` module, in WAL mode with a busy timeout. Appends run in an immediate transaction that checks the case version, backed by a `UNIQUE (case_id, version)` constraint. Triggers reject `UPDATE` and `DELETE` on events. The domain depends only on the `EventStore` interface in `src/domain/hub.ts`.

## Consequences

- No native build step, so installation works anywhere Node.js 22.13 or later runs.
- Concurrent local sessions are safe; a lost race surfaces as a conflict.
- The triggers prevent accidents, not tampering (see `docs/security.md`).
- Another backend needs only the three `EventStore` methods.

## Alternatives considered

- `better-sqlite3`: mature, but needs a native module build.
- PostgreSQL: better for shared deployments, too heavy for a local prototype.
- JSON files: no transactions or concurrent writers.
