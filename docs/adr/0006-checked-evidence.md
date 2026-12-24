# 6. Check evidence against systems of record, at three levels

Status: Accepted (2026-12-24); amended the same day for the flag rule and binding, after the first slice was built

## Context

Every evidence link in milestone 1 is `reported` (ADR 0004). A synthetic pilot of supplier payments across a bank, a ledger and a document store, run on 2026-12-24 (22 cases, 60 write calls), showed why that is not enough:

- 11 of 60 writes disagreed with the state the system of record later reported. Two tasks stayed `done` on payments that were reversed two days after the agent read them back as executed, and four `blocked` notes went stale.
- A successful tool call proves little: three payments the gateway logged as failed (`ok: false`, a timeout) had in fact executed.
- No assessed tool reads back business state or evaluates outcomes. Gateways (Toolport, Obot, ContextForge) already log invocations, and Aries gates come closest, but only for CI.
- Gateway audit records matched claims uniquely only by argument hash (51 of 51), never by tool and time alone (1 of 51). Identical concurrent calls stay ambiguous even with the hash.

The maintainer asked that evidence distinguish an observed invocation, a verified resulting state and a verified business outcome, that the Hub complement gateways and agent memory instead of replacing them, and that only synthetic or non-sensitive data be used until M4 to M6.

## Decision

Evidence keeps its reported claim and can gain checks, each recorded as a new event. A check is labelled verified only when the hub itself performed the read; anything a client reports stays reported.

**Levels.** Each check has one level, and no level is inferred from another:

- `invocation_observed`: a gateway audit record shows the claimed call and its outcome.
- `state_verified`: the hub read the object from its system of record and observed the stated values at a recorded time.
- `outcome_verified`: the case's criteria for an object hold over state checks. A person's confirmation is recorded as `attested`, never as verified.

**Structured claims.** `evidence.linked` gains an optional `invocation` field: the tool name, the object reference it acted on (such as a payment ID), and optionally the argument hash the gateway records. The hub never stores raw arguments, because they may carry sensitive data. This changes the payload, so `evidence.linked` moves to `schema_version` 2 with an identity upcaster for version 1 events.

**Check event.** `evidence.checked` records the evidence ID, the level, the method (`read_back`, `gateway_audit`, `rule` or `attestation`), the read that was made (tool and object-reference arguments), the predicate, the result (`confirmed`, `contradicted` or `unreachable`), and only the observed fields the predicate names, as small scalar values. The reducer shows the latest check per evidence item. It flags a task that is `done` while any of its evidence was contradicted by the latest check that reached the system: an `unreachable` check says nothing about the object, so it neither raises nor clears a flag, and an outage cannot hide a known contradiction.

**Binding.** When evidence names an object in its `invocation`, a check is valid only if the read is of that object. The checker configuration names, for each read tool, the arguments that together identify the object; their values joined with `/` must equal the reference, such as `klaridata/hub/v0.1.0`. The check records those argument names. Otherwise the hub refuses the check before reading, so a read of a different object can never confirm the claim.

**Missing objects.** The configuration can name, for each read tool, the error texts that mean the object does not exist. The hub records such a read as `contradicted` with `object_missing`, because a claim about an object that was never created is false, not unchecked. Every other error stays `unreachable`.

*Amended 2026-12-24 after a rehearsal on GitHub releases:* binding first accepted any one matching argument, so a tag was not tied to its repository, and a release that was never published came back `unreachable` without a flag. `evidence.checked` moved to `schema_version` 2; version 1 checks replay under the first rule.

**Who reads.** A `check_evidence` tool and CLI command run the read inside the hub process. The hub connects as an MCP client over stdio to a read-only gateway profile configured on the machine, so it holds no system credentials and no gateway bearer token. With Toolport this must be its own gateway instance or a stdio client, because its shared HTTP router intersects tool scopes across profiles. `invocation_observed` checks read the gateway's audit file and match on tool, object and argument hash, and report ambiguity instead of guessing.

**Repeat checks.** A check is a fact about one moment, and states change later. The hub does not schedule checks; a client re-runs `check_evidence`, for example from an agent schedule or a cron job.

**First slice.** Build structured claims, `evidence.checked` for `read_back` checks, and the contradiction flag. Defer `gateway_audit` matching, outcome criteria and rule evaluation, attestation, and process templates until a second process, ideally a real non-sensitive one, confirms that the write→read pairings and criteria carry over (pilot hypotheses H3 and H4).

## Consequences

- Readers can tell an agent's claim from what the hub saw, and a contradicted `done` task is visible without reading the history.
- The checker's predicate is chosen by the caller and is recorded with the check; only the observation is the hub's own. Until M5, a check is only as trustworthy as the database file.
- Some systems report an object the checker may not see as not found, so a checker with too little access can contradict a true claim. The configuration must give it access to what it checks.
- The hub depends on a read-only MCP connection the user configures; without one, `check_evidence` returns an error and everything stays reported.
- Recorded observations could still carry sensitive values if a predicate names them; the limit to named scalar fields reduces, but does not remove, that risk.
- Not addressed: correcting a wrong check (a later check supersedes it), cross-case links, and per-object outcome criteria. They stay findings until a need recurs.

## Alternatives considered

- Clients report check results: simpler, but a reported check is just another claim and adds nothing over today's notes.
- The hub calls systems directly with their credentials: duplicates gateways and puts credentials in the hub before M6.
- Store raw call arguments for matching: reliable, but moves sensitive data into the event log.
- Match claims to audit records by session: the gateway's session ID is internal and agents cannot cite it.
- Adopt Aries gates: closest prior art, but limited to CI results and a separate tracker.
