---
name: verified-outcomes
description: Track work in a Klaridata Hub case so that "done" means checked in the system that owns the record, not reported. Use when starting, continuing or reviewing a Hub case whose result lives in another system, such as a payment, booking, order, release or filing.
---

# Verified outcomes

A successful tool call does not show that the goal was met. A payment can be accepted and later rejected, or executed and later returned. Decide what done means first, check it in the systems that own the records, and leave a case the next agent can judge without asking you.

Use the Hub's tools: `get_case_context`, `add_task`, `set_task_status`, `record_decision`, `link_evidence` and `check_evidence`. Pass the same `actor` on every write.

## Start or resume

Call `get_case_context`. If the case has an active decision titled "Done means", go to [Resume](#resume). Otherwise:

1. **Find out how each result can be read back.** Look at the read tools of the systems involved. Look up the objects before changing anything.
2. **Record a decision titled "Done means".** In the rationale, write one line per criterion: what must be true, the read tool, the object, and the fields with their expected values. Include:
   - the amounts, dates and identifiers that make it the right result, not only a status
   - a read that would show the result being undone. A ledger can still say "paid" after the bank returned the money, so check the bank too.
   - the final check date: when the result can no longer change in practice, such as the end of the period in which a bank returns payments. If you do not know it, choose a reasonable date and say it is your assumption.
   - anything no system can show, with the person who must confirm it
3. **Compare the criteria with the case's objective.** Ask whether all of them could hold while the objective is still not met. A merged fix, for example, helps nobody until it is deployed. Add what is missing.
4. **Add one task per step, plus a last task "Outcome verified".**

Use reads that `check_evidence` can make. If it refuses a tool, look for the same fact in a record it can read: a ledger entry that names the matched statement line can stand in for the statement. If there is none, name the person who must confirm that criterion.

If sources disagree before you act, such as a document and a ledger with different amounts, do not choose one. Set the task to `blocked` and name who must decide.

## For each step

1. Do the work in the system that owns it. If a write fails or times out, read the state before you retry: it may have gone through.
2. Call `link_evidence` on the step's task with an `invocation`: the `tool` you called and the `object_ref` you will read back. Evidence cannot be edited, so get the reference right first:
   - Use exactly what the read tool needs to find one object, such as `PMT-0001`. Join parts with `/` only when the read takes several arguments, such as `owner/repo/tag`.
   - If the step touched two objects, such as an invoice and a statement line, do not join them. Reference the one whose record shows the result, or link evidence for each.
3. Call `check_evidence` with the read tool and the expected values from "Done means".
4. Set the status from the result:

| Check | Task |
| --- | --- |
| `confirmed` | `done` |
| `contradicted` | `in_progress` or `blocked`, with what was observed and the next step |
| `unreachable` | Leave it open. Nothing was learned; try again later. |

A result that is still pending, such as a payment that is accepted but not executed, also shows as `contradicted`: the claim is not true yet. Keep the task `in_progress`, note that it is pending, and say when to check again. Do not repeat the action.

If a read tool is not available to `check_evidence`, say so in the note and keep the claim as reported. Never write "verified" for something only you read.

## Outcome verified

Link evidence for every criterion to the "Outcome verified" task and check each one in the same pass. Check the final state you expect, not a state the work has since moved past, such as "approved" on an invoice that is now paid. Then:

- **All confirmed, on or after the final check date:** set it to `done`. Do not keep the case open for changes that are only theoretically possible.
- **All confirmed, before that date:** keep it `in_progress` with the note "Holds as of <date>. Final check on or after <date>."
- **Anything else:** keep it open and name the criterion that fails, who acts next, and when to check again.

Before you set it to `done`, read the objective again. If every criterion holds but the objective is not met, keep the task open, record a new "Done means" that supersedes the old one, and add a task for what is missing. Put the gap in the case, not only in your reply.

Criteria that a person confirms stay open until that person has done so. Note who and when, and call it confirmed by them, not verified. An approval or merge from an account that agents also use does not show that a person looked: ask them.

## Resume

1. Read "Done means", the notes on open tasks, and any `contradicted_evidence`.
2. Run the checks on "Outcome verified" again, even when earlier ones were confirmed. On or after the final check date, this is the final check: close the case if everything is confirmed. Do not re-run a step's own checks against a state the work has moved past, such as "approved" on a paid invoice: that flags a finished step for no reason.
3. If a check is now contradicted, set every task it undoes back to `in_progress` or `blocked` with what was observed. Do not repeat a payment, order or other outside action unless you are authorised to and have read why it failed.
4. If "Done means" was wrong, record a new decision that supersedes it. Do not loosen a criterion to make a check pass.

## Report

Say which criteria the Hub confirmed and when, which failed, which wait for a person, and when to check again.
