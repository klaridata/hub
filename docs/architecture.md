# Architecture

Klaridata Hub stores every change to a case as an immutable, versioned event and derives all state by replaying those events. This gives each case a complete, ordered history that any MCP client can read, and lets the hub reconstruct any past state exactly.

This document covers milestone 1: a local MCP server over stdio with SQLite storage. Later milestones are in the [roadmap](roadmap.md); the reasons behind each choice are in the [ADRs](adr/).

## Layers depend inward on the domain

```
MCP client ──stdio──▶ src/mcp/server.ts ──▶ src/domain/hub.ts ──▶ EventStore port
                      (tool schemas)        (commands, queries)        ▲
                                            src/domain/state.ts        │
                                            (pure reducer)       src/store/sqlite.ts
```

- **Domain** (`src/domain`) defines event schemas, the reducer, and the `Hub` commands. It imports neither MCP nor SQLite.
- **Transport** (`src/mcp`) maps each MCP tool to one `Hub` call and turns client errors into tool errors.
- **Storage** (`src/store`) implements the `EventStore` port with one SQLite file.

A future HTTP transport, connector runtime, or PostgreSQL store plugs into the same domain.

## Events are the only stored state

Each event has an envelope and a typed payload:

| Field | Meaning |
| --- | --- |
| `event_id` | Random UUID. |
| `case_id` | The case the event belongs to. |
| `version` | 1-based position in the case's log. Unique per case. |
| `type` | `case.created`, `task.added`, `task.status_changed`, `decision.recorded`, `evidence.linked`, or `evidence.checked`. |
| `schema_version` | Payload schema version of its type. `evidence.linked` and `evidence.checked` are at 2; every other type is at 1. |
| `recorded_at` | Server time when stored. Never decreases within a case. |
| `reported_actor` | Free-text name the client supplied. Not authenticated. |
| `data` | Payload, validated by the type's Zod schema on write and on read. |

Each type has its own current schema version. The store writes new events at that version and upcasts older payloads on read, so a stored `evidence.linked` at version 1 replays as version 2. It refuses versions newer than it knows.

There is no table of cases or tasks. `replay(events)` folds events through `applyEvent`, a pure function, to produce the case state. Because IDs and timestamps are inside the events, replaying the same events always gives the same state.

Historical state uses the same path with fewer events: `as_of_version` replays events up to that version, and `as_of_time` replays events recorded at or before that time. Version is the authoritative order; time is a convenience for people.

## Commands validate with the reducer

A command such as `addTask`:

1. Replays the case to get its current state and version.
2. Builds the new events, assigning per-case IDs (`T3`, `D2`, `E5`).
3. Folds those events through the reducer, which rejects anything that breaks an invariant, such as a status change from the wrong state or superseding a superseded decision.
4. Appends them, expecting the version from step 1.

If another process appended first, the store raises a conflict. Without `expected_version`, the hub repeats steps 1 to 4 up to three times, so concurrent clients never overwrite each other and IDs stay unique. With `expected_version`, the conflict goes back to the client, which should re-read the case before deciding again.

## Concurrent sessions share one SQLite file

Each MCP client starts its own server process. All of them open the same database file in WAL mode with a busy timeout. Appends run in an immediate transaction that checks the case version, and a `UNIQUE (case_id, version)` constraint backs that check. Triggers reject `UPDATE` and `DELETE` on the events table to prevent accidental edits.

Replaying a whole case on every call is linear in its event count. That is fine for the hundreds of events a case holds in this prototype; snapshots can come later if a case grows large.

## Reported information is labeled as such

The hub records what clients tell it without checking it. Every event carries the actor name the client reported, and every evidence link has `assurance: "reported"`. A later verifier can add verified evidence alongside, without rewriting history. See [ADR 0004](adr/0004-reported-vs-verified.md).

## The hub checks evidence by reading it back

`check_evidence` is the one command that leaves the hub ([ADR 0006](adr/0006-checked-evidence.md)). `Hub.checkEvidence` calls the `EvidenceReader` port; `src/mcp/checker.ts` implements it by starting the configured read-only MCP server over stdio, calling one allowlisted tool, and closing the connection. The command keeps only the fields the predicate names, compares them, and appends an `evidence.checked` event. The read happens in the command, before the append; the reducer only folds the recorded observation and checks that its result follows from the predicate and, when the evidence names an `invocation`, that the arguments the configuration names as identifying the object give its `object_ref`. The command runs that rule before the read too, so a read of another object is refused without contacting the server.

The reducer shows each evidence item's latest check and the result of the latest check that reached the system, and flags a `done` task whose evidence was last observed contradicted. An object the system says does not exist counts as contradicted. An `unreachable` check is recorded but neither raises nor clears that flag.

## Git stays authoritative for code and specifications

The hub does not copy code, specifications, or ADRs. It links to them as evidence and holds the operational state around them: which milestone is in progress, what was decided, and what supports it. The roadmap case, created by `seed-roadmap`, is the first example.
