---
title: Parallel work coordination assessment
date: 2026-12-25
status: current
source: https://ampcode.com/threads/T-01a2aa85-09e2-708e-bf4e-8c4329027e08 (private)
source_thread: https://ampcode.com/threads/T-01a2aa85-09e2-708e-bf4e-8c4329027e08 (private)
hub: Parallel work coordination experiment, tasks T1 to T6, decision D1 and the classification decisions; Hub M1 dogfooding, task T27
---

# Parallel work coordination assessment

**Independent agents and people can share work in one Hub case with today's tools and a portable skill, except for one thing: the Hub does not stop a second worker from claiming a task that is already taken.** Discovery, dependencies, blockers, human approvals, handoffs and external work items all worked as conventions. Exclusive claiming failed once as a convention, so it needs a small primitive, and remote agents such as Amp Orbs cannot reach the Hub at all until the remote transport and authenticated identities exist (M7 and M4).

We tested this before using the Hub to coordinate the upcoming work on remote lab provisioning, cross-agent access, evidence verification and business operations pilots. Linear's delegation model was the inspiration, with the constraint that the Hub must not become an orchestrator, scheduler, board or project management tool. The sections below give the measurements, the comparison with existing tools, and the split between conventions and primitives.

## The skill and the rig

[`skills/delegated-work`](../../skills/delegated-work/SKILL.md) is a portable skill that uses only existing Hub tools. Each task's description starts with `Done when`, `Depends on` and `Needs` lines. A task is ready when it is `todo` (or its claim has expired), its dependencies are `done` without contradicted evidence, and the worker has what it needs. A worker claims by re-reading the case and calling `set_task_status` with `expected_version` and a note that holds a lease time. Blocked notes name a person and where they were asked, and releases name what is done, what is left and where the work is. The skill builds on `verified-outcomes` for checks and `shared-documents` for handoffs of documents.

All runs used disposable databases, synthetic data and a read-only mock system of record, so `check_evidence` could read work products back.

## Claims are exclusive only if every writer re-reads first

A probe started several Hub clients at once against one `todo` task, through the MCP server:

| Claim method | Workers | Told they won | Status events written |
| --- | --- | --- | --- |
| `set_task_status`, no `expected_version` | 10 | 10 | 10, last note wins |
| Same, 2 seconds after another claim | 1 | 1 | Accepted, previous owner replaced |
| `expected_version` from a fresh read | 10 | 1 | 1 |
| Skill's rule: re-read, claim only if `todo`, retry on conflict | 10 on one task | 1 (9 backed off) | 1, 19 calls in total |
| Same rule, 10 different tasks in one case | 10 | 9 (1 gave up after 8 tries) | 9, 48 calls in total |

The command derives a status change's `from` from current state, and the reducer accepts `in_progress` to `in_progress` with a note. So a claim is safe only when it rests on a read that showed the task free. The version check covers the whole case, which also makes unrelated claims in a burst retry each other.

## Five agents followed the conventions, with one breach

A synthetic case of eight tasks mirrored the four workstreams: a dependency chain from lab plan to VM to access prototype, an approval gate on the paid VM, a task claimed by a person with a valid lease, a task left by a dead agent with an expired lease and partial work, an external tracker item that had to close first, and a summary task that waited on three others. Three agents ran in parallel (two Claude Haiku 5.5, one Claude Opus 5.5). Then the experimenter acted as the people: approved the VM, released the person's half-done task with a handoff note, and closed the external item in its tracker without mentioning it in the Hub. Two fresh agents (Haiku and Opus) continued.

Measured from the case history (46 events), not from the agents' reports:

| Behavior | Result |
| --- | --- |
| Dependency violations | 0 |
| Valid claim held by a person | Respected by all 3 agents that met it; the person released it before the last 2 started |
| Expired claim with partial work | Taken over once; 2 other agents lost by version conflict |
| Approval gate | Claimed once, the person was asked, task blocked, no work done before approval; picked up after approval |
| Person's handoff of half-done work | Finished as the release note described |
| External item | Read in its tracker, never copied; the dependent task became ready only after it closed |
| Task no agent could do (no pilot tool) | Blocked with a request to a person, no fabricated result |
| Duplicate claim | 1: a Haiku agent claimed a task under another agent's unexpired lease, with a correct `expected_version`. The Hub accepted it and the second agent overwrote the first one's work file |
| "Done" on a weak check | 2: the check read back a file the same worker had written, so it showed only that the file existed. Another agent flagged it; the Hub could not |
| Version conflicts | 11, against 31 successful agent writes; every one was followed by a re-read before deciding again |

The skill was revised after the run and after review: re-check the lease at claim time, start every `in_progress` note with the lease, check that a task is still yours before each write on it, resume blocked tasks whose unblock condition holds, follow `Replaced by` through cancelled dependencies, accept an approval once it is recorded, and write `Done when` against the system that shows the effect, not a record the worker writes itself. The revision has not been re-run.

## Existing tools cover tracking, not checked results

| Need | Hub today | Best existing option |
| --- | --- | --- |
| Find ready work | Read the case; no query | `bd ready` in beads, `task-master next`, GitHub blocked-by, Linear views |
| Exclusive claim | Opt-in, per-case version | beads `--claim` with leases and heartbeats; Linear and GitHub assign but do not lock |
| Dependencies | Description text | Native in beads, Taskmaster, GitHub Issues and Linear |
| No overlapping edits | Claims only | MCP Agent Mail file leases with Git hooks; branches and pull requests |
| Acceptance and outcome | `check_evidence` reads results back in their system of record | beads gates read PR and CI state only; none check business records |
| Blockers and people | Status notes; notifies nobody | Linear agent sessions (`awaitingInput`), beads human gates, comments and mentions |
| Reach across machines | None (stdio, one machine) | Linear and GitHub are hosted; beads syncs through Git; Agent Mail is one machine |

Work items that already live in GitHub Issues, Linear or another tracker stay there. A Hub task records only that the case waits on the item, links it, and reads its state in its own tool when a dependency is evaluated.

## Conventions, existing tools, or primitives

- **Convention, shown to work:** discovering ready work, dependencies between tasks, acceptance criteria as `Done when` checks, progress and blocker notes, handoffs through release notes and evidence links, and external items read where they live.
- **Existing tools, not the Hub:** notifying people (thread mentions, issue comments), file-level exclusivity (branches, pull requests, Agent Mail leases), and ready queues across many items (GitHub Issues, beads).
- **Criterion-writing rule, not a primitive:** a check is independent only if the worker cannot write the record it reads. The Hub cannot know who controls a system, so the rule lives in the skill and in which read tools the checker exposes.
- **Primitive needed:** exclusive claiming. A rule that callers may skip does not fix it: an optional expected status, like the optional `expected_version`, protects only workers who pass it, and the rehearsal breach came from a worker that did not follow the rules. Renewals and takeovers are both `in_progress` to `in_progress`, so status alone cannot tell them apart, and a former owner can also overwrite a takeover by setting the task to `done`. The proposal is therefore mandatory and keyed to the claimant: the reducer remembers who put a task in `in_progress` (the reported actor of that change, or of the latest takeover), and refuses any status change on that task by another actor unless the change says it takes over. A renewal is a change by the claimant; a takeover is explicit and visible in the history. This adds an optional `takeover` field to `task.status_changed` at a new schema version, and the rule applies only to events at that version, so stored histories keep replaying. It compares reported names, so it keeps honest workers apart and stops nobody determined to impersonate (M4). It is proposed under the feature bar and not built.
- **Roadmap, not conventions:** cross-agent access (M7) and authenticated approvals (M4). Until then, take approvals from systems that authenticate people, such as a pull request review from a person's account, and keep work items that remote agents share in GitHub Issues.

## Next

1. Decide on the claim proposal (Hub M1 dogfooding, T27).
2. Re-run the rehearsal on the revised skill, with the old skill as a control.
3. Start the live trial on the real workstreams once remote access exists; until then run it with local threads and people only.
