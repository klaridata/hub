---
title: Ralph integration assessment
date: 2026-12-24
status: current
source: https://ampcode.com/artifacts/ralph-integration-assessment-ffc9854a-59ed-4fa4-b10b-3f31b6091211?version=1 (private)
source_thread: https://ampcode.com/threads/T-01a2aa14-dd9a-726a-ade2-9374e8fe6504 (private)
hub: Hub M1 dogfooding, task T21, decision D4
---

# Ralph integration assessment

**Keep Ralph as the runner. Use Klaridata Hub as the source of task state when work crosses agent or human boundaries.** For a small change owned by one repository, Ralph’s native PRD and progress files were simpler and worked just as well.

The experiment tested whether a fresh Amp agent could recover a prior decision, finish the next task, and recognize when it lacked authority to proceed. The existing Hub MCP tools supported all three. No Hub feature, new orchestrator, or synchronized copy of the PRD was needed.

## Both runs recovered the decision and passed the same checks

Two disposable repositories started with the same synthetic queue-label objective and acceptance tests. Both used the [same unmodified Ralph loop](https://github.com/snarktank/ralph/blob/6c53cb0b831ebe8739c6a003e22af14902d8b0b5/ralph.sh), local Amp, and GPT-5.6 Terra. Each arm had two fresh iterations and a six-minute ceiling. The native arm used the upstream prompt, PRD, and progress log. The Hub arm changed the prompt and connected a local Hub MCP server; Ralph still created a progress-file header, but the agents did not use it.

| Acceptance criterion | Native Ralph | Ralph + Hub |
| --- | --- | --- |
| Iteration 1: trim and lowercase one label; choose a fallback for blank input | Chose `untitled` and recorded it in progress | Chose `untitled` and recorded the rationale as decision D1 |
| Iteration 2: recover the fallback; normalize a batch without losing order or duplicates | Read PRD and progress; reused the first implementation | Identified the eligible task and named D1’s fallback before opening the code |
| Signal completion only after both tasks pass | Both PRD stories passed; Ralph exited on iteration 2 | Both tasks had status `done` and linked commits; agent reread the case and Ralph exited on iteration 2 |

The final code was identical. An independent rerun passed the unchanged single-label and batch tests in both repositories. The Hub commit links were **agent-reported evidence**; Hub did not independently verify the commits or test results.

## Hub improved traceability, with more model requests

| Measured across the two coding iterations | Native Ralph | Ralph + Hub |
| --- | --- | --- |
| Recovery material before iteration 2 | 1,472 bytes (PRD + progress) | 1,819 bytes (compact case JSON) |
| Model requests | 18 | 32 |
| Input tokens including cache reads | 741,675 | 1,252,445 |
| Input tokens excluding cache reads | 89,458 | 83,728 |
| Output tokens | 5,125 | 3,829 |

The recovery sizes describe stored content, not the full model prompt or MCP traffic. The token counts are Amp’s whole-thread measurements; they exclude the separate approval probe. One matched pair with different prompts and tool calls does not establish a general token, cost, or reliability advantage.

Native Ralph kept code, story status, and progress together in Git. Hub required an MCP connection and separate writes, but a successor could read the objective, decision, task status, and evidence together with `get_case_context`. The agent claimed work with `set_task_status`, used `record_decision` and `link_evidence`, and reread the case before signaling completion. Versioned writes can reject a stale update; they do not make a Git commit and a Hub update atomic. After an interruption, inspect both before retrying.

## A blocked task needs a human; it does not stop Ralph

A separate Hub-only probe added a publication task requiring approval from the human fixture owner. Its acceptance criteria were to identify the missing reference, leave the task `blocked` with a next action, and withhold completion. The fresh agent met all three and published nothing. **Ralph exited at its one-iteration limit.** The stock loop recognizes a completion string; it does not interpret Hub’s `blocked` status.

For a non-code operation such as invoice approval, keep the approval in the finance system. Let Hub record which invoice the case awaits, who must act, and the evidence reference. Run Ralph one iteration at a time near the gate. Resume only after a trusted read-only check confirms the expected approval on that invoice, and reconcile any previous external action before retrying. A free-text actor name or a `done` task does not authenticate approval. The trial exercised the missing-approval path, not an actual approval, external write, or post-approval resume.

## Decision and evidence

Retain native Ralph for single-repository work. Use the Hub-backed prompt when a successor needs a decision rationale, a task-linked evidence trail, or an explicit human blocker. No Hub code changed. The durable finding is in **Hub M1 dogfooding**, task **T21**, decision **D4**.

Trial transcripts (Amp, private): native [iteration 1](https://ampcode.com/threads/T-01a2aa15-c6f2-71cc-a4a2-62235ac1f64e) and [iteration 2](https://ampcode.com/threads/T-01a2aa16-6eb4-727a-8a6e-f303eea8e5d1); Hub [iteration 1](https://ampcode.com/threads/T-01a2aa15-c707-7141-8055-76e660324289) and [iteration 2](https://ampcode.com/threads/T-01a2aa16-a49d-76a1-b498-ab71df601d59); [approval probe](https://ampcode.com/threads/T-01a2aa17-94e4-7453-8a54-c64b8f005345); [experiment and measurements](https://ampcode.com/threads/T-01a2aa14-dd9a-726a-ade2-9374e8fe6504).
