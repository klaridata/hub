---
name: delegated-work
description: Share work in a Klaridata Hub case between independent agents and people, so each task has one owner, waits for what it depends on, and is handed off with its evidence. Use when picking up, claiming, splitting, blocking, releasing or handing off a task in a Hub case that other threads, Orbs, agents or people also work on.
---

# Delegated work

Several agents and people may read and write the same case without talking to each other. The case is the only place they meet, so everything another worker needs goes into it: who owns a task, what it waits on, what done means, and where the work is. Nothing here runs or schedules work; each worker decides for itself, by these rules.

Use the Hub's tools: `list_cases`, `get_case_context`, `add_task`, `set_task_status`, `record_decision` and `link_evidence`. Pass the same `actor` on every write, such as `amp-T-01a2b3c4`. The actor name is reported, not authenticated: a claim keeps honest workers apart, it does not stop anyone.

## Where a work item lives

- If the work already has an item in GitHub, Linear or another tracker, that tool stays authoritative. Add a Hub task only for what the case waits on, link the item as `url` evidence on it, and never copy its status, assignee or comments into the Hub.
- Otherwise the Hub task is the work item.

## Writing a task

Tasks cannot be edited after they are added, so write the description completely. Start it with these lines, each only when it applies, then free text:

```
Done when: <what must be true, the read that shows it, or the person who confirms it>
Depends on: <T2, T5 in this case; or "case <title> T3"; or the URL of an external item>
Needs: <access, or a named person's approval, such as "approval from <name>" or "push to klaridata/lab">
```

Write "Done when" as a check, as described in the verified-outcomes skill, such as `get_commit klaridata/hub <sha> has sha <sha>`. Read the system that shows the effect, not a record the worker writes itself: a VM's state comes from the provider, not from a file the worker created, because a read of your own note only shows that you wrote it. A task with no "Done when" is not ready: add it in a new task or ask the case owner.

These lines are what workers check. The case-wide "Done means" decision from the verified-outcomes skill belongs to the case owner and to whoever takes the "Outcome verified" task.

To change a task's scope, add the new task with the full description, then set the old one to `cancelled` with the note `Replaced by T9`. To split a task, add the parts with `Discovered from: T4` in their descriptions, then cancel T4 with `Replaced by T9, T10`. Tasks that depend on T4 then wait for its replacements, as described in [Finding ready work](#finding-ready-work).

## Finding ready work

Call `list_cases`, then `get_case_context` on the case you were pointed to. A task is ready for you when all hold:

1. Its status is one of these:
   - `todo`
   - `blocked`, and you have read that its "Unblocks when" condition now holds
   - `in_progress` with an expired lease (see [Leases](#leases)). An `in_progress` task whose lease has not expired belongs to someone else, even if you could finish it faster.
2. Every task in "Depends on" is `done` and has no `contradicted_evidence`. A dependency that is `cancelled` with `Replaced by T9, T10` counts as done when every replacement is, following each `Replaced by` in turn. Every external item there shows the state the task needs, read in its own tool.
3. You have everything in "Needs". A person's approval counts once it is recorded as a decision with their name and the date, or can be read in a system that authenticates people, such as a pull request review from their account. An agent cannot give it.
4. It has a "Done when" line.

Take the first ready task in the order they were added, unless the case owner said otherwise. If nothing is ready, say which tasks are waiting and on what, and stop. Do not start a task that is not ready to save time.

If a ready task needs something you cannot do, such as a tool or system you have no access to, leave it for a worker who can, or claim it and block it as described in [Blocked](#blocked) when only a person can.

A `todo` task that meets everything except a person's approval in "Needs" waits for that person, and nobody has asked yet. Claim it, ask them, and set it to `blocked` as described in [Blocked](#blocked). Do not do any of its work first.

## Claiming

Claim before doing any work, one task at a time:

1. Call `get_case_context` and note the case `version`.
2. Check again that the task is ready. If it is now `in_progress` under someone else's unexpired lease, pick another task.
3. Call `set_task_status` with `status: "in_progress"`, `expected_version` set to that version, and a note that starts with the lease, such as `Claimed by <actor> until <ISO time at most 4 hours ahead>. Next: <first step>.`
4. If it fails with a conflict, go back to step 1. Another write landed first; it may have been a claim of this task or a change to another one. Give up after five conflicts and say so.

Pass `expected_version` on every `set_task_status` call, and re-read the case on a conflict before you retry. The Hub accepts a second `in_progress` on a task that is already `in_progress`, so the earlier owner is overwritten without an error unless the claim was based on a read that showed the task free. Only steps 1 and 2 protect another worker's claim; nothing in the Hub does.

To take over a task whose lease has expired, claim it the same way with the note `Claimed by <actor> until <time>. Took over from <previous actor>, lease expired <time>. Next: <step>.` Before doing anything, read the evidence the previous owner linked and check the systems involved, because its work may have gone through.

## Leases

Each note replaces the previous one, so every note you write on an `in_progress` task starts with `Claimed by <actor> until <time>.`, including progress notes, renewals and the note that a result is only reported. Renew before the lease ends, by writing the same status with a later time and the next step.

An `in_progress` task whose note has no lease, such as one written by another skill, has a lease that ends 4 hours after its `updated_at`. Before you take it over, read `get_history` to see who changed it last.

Before every write on a task you claimed, whether a renewal, a block, a release or `done`, re-read the case and check that the task's note still starts with `Claimed by <your actor>`. If it names someone else, the task is theirs now: stop, link what you did to it as evidence, and say so. `expected_version` does not protect you here, because a former owner who re-reads gets a current version too.

## Working in parallel

- Do the work where it lives, named after the task so others can find it: a branch such as `<topic>-T4`, or a pull request whose title ends with `(Hub T4)`.
- Do not change files, objects or external items that another `in_progress` task names. Add a task with `Depends on` instead.
- At each step that changes something outside the Hub, renew the lease with what you did, so a successor knows where you stopped.

## Blocked

When the task cannot go on without something you cannot do, set it to `blocked` with this note:

`Waiting on <person, task or URL> to <action>. Unblocks when <read or confirmation>. Asked <where and when>.`

Ask the person where they will see it, such as a mention in their thread or a comment on the external item, not only in the Hub, which notifies nobody. A blocked task has no owner: whoever finds it unblocked claims it again.

A person intervenes by changing the task themselves or by telling an agent what they decided. Record a decision for anything they approved, with their name and the date, and say it was confirmed by them. An approval from an account agents also use does not show that a person looked.

## Releasing and handing off

When you stop before the task is done, release it: set it to `todo` with the note

`Released by <actor>. Done: <what>. Left: <what>. Work at: <branch, PR or E-number>. Reported, not checked: <claims>.`

Link everything a successor needs before you release: the branch or pull request as `url`, a commit as `git_commit`, a document as described in the shared-documents skill. Link your thread too. Never paste the work itself into the Hub; link where it is.

## Done

Set a task to `done` only when its "Done when" holds, checked as described in the verified-outcomes skill. A criterion a person must confirm stays open until they have. If you can only report it, keep the task `in_progress` with a note that keeps your lease, says the result is reported, and names who can check it.

When you finish, look for tasks whose "Depends on" this one completed, and leave them for whoever claims next. Do not claim the next task in the same write.

## Report

Say which task you claimed, its state now, what you linked, and what waits on whom.
