---
title: Coordination alternatives assessment
date: 2026-12-25
status: current
source: Claude Code session, 2026-12-25 (private)
source_thread: Claude Code session, 2026-12-25 (private)
hub: Remote Hub and adaptive provisioning, task T12
---

# Coordination alternatives assessment

**Recommendation: adopt an existing coordinator and keep the Hub for business context and evidence checks (option B). Try Kairos first, with synthetic work.** Pause the Hub's own Postgres store, HTTP server and exclusive claims until that trial ends. This is a proposal; the maintainer has not decided.

In a local test, unmodified [Kairos](https://github.com/ScienJus/kairos/tree/8efd58cb6a143f2a7f0672caf88d93252f875796) behind unmodified [agentgateway v1.8.1](https://github.com/agentgateway/agentgateway) did what the Hub would need three code projects to do: remote MCP access, a verified identity per agent thread, and exclusive claims with takeover. The connection between them was about 30 lines of configuration. Kairos does not check whether a reported result is true. That is the Hub's distinct part.

The main risk is maturity. Kairos is an alpha with two contributors and three GitHub stars, and its APIs may still change.

## What was compared

Findings come from source code and project metadata read on 2026-12-25. Only Kairos and beads were run.

| Project | License | Remote MCP and authentication | Claims and recovery | Fit |
| --- | --- | --- | --- | --- |
| [Kairos](https://github.com/ScienJus/kairos/tree/8efd58cb6a143f2a7f0672caf88d93252f875796) | Apache-2.0 | Stateless Streamable HTTP; bearer tokens or trusted headers; no external token issuer | Exclusive, leased, old owner locked out | **Trial.** Postgres or SQLite, human tasks and reviews, not tied to code. Alpha |
| [beads](https://github.com/gastownhall/beads/tree/d021f43ba033056bf87a02768f85747f418f96b8) | MIT | Separate MCP server documented for local use; the HTTP API's token is shared, so it does not identify the caller | Exclusive, leased | Most mature agent tracker here. Good for local coding work; no Postgres store found |
| [taskgraph](https://github.com/BudEcosystem/taskgraph/tree/679ae68d92afb6a7b8503762f656dd89b0d6483e) | Apache-2.0 | No authentication found | Atomic claim, heartbeat recovery | SQLite only; not safe to expose as it is |
| [llm-bus](https://github.com/danieldoderlein/llm-bus/tree/6bc3b4ff38026f987c9231997ac4e8d096977a84) | AGPL-3.0 engine, MIT kit | Stateless HTTP with OAuth | Task states and dependencies; leases cover shared surfaces, not tasks | Its README calls the open repository an older version of the hosted engine |
| [Plane](https://github.com/makeplane/plane/tree/6f1405541db8882ba343e8cf428ad1f56568735c) | AGPL-3.0 | Separate MCP server, not evaluated | Assignees; no claim lease found in the issue model | Strong tracker for people, but about 13 services to self-host |
| [Axle](https://github.com/ReyemTech/axle/tree/5820402f6cea789d6aa9a52578a5a2e829157a70) | Elastic License 2.0 | Streamable HTTP, bearer tokens | Leases with an epoch, plan approval | Close to Kairos, but not open source and focused on code. The fallback to test if the license is acceptable |

Also found: workstream-mcp and agentcollab, both new and without stars, and mcp_agent_mail, which covers messages and file leases rather than business tasks.

## Experiment

**Setup.** Kairos and Postgres 17 ran in containers with agentgateway in front, on one machine. Ten MCP clients used signed five-minute tokens shaped like [Amp workload identity](https://ampcode.com/docs/customize/mcp) tokens. A test key signed them, not Amp. The gateway checked signature, issuer, audience and workspace, then set the Kairos identity from the user and thread in the token. The work was a synthetic supplier payment: plan, human approval, human payment, research and a report. The criteria come from the [parallel work rehearsal](2026-12-25-parallel-work-coordination.md). Scripted clients made the calls, so this tests what the server enforces, not how well agents follow it.

| Criterion | Kairos behind agentgateway | Hub today |
| --- | --- | --- |
| Missing, expired, wrong-audience or other-workspace token | All refused | No remote access |
| Ten threads claim one task | 1 wins | 1 wins only if every caller passes a fresh `expected_version`; otherwise all 10 |
| Another thread uses the owner's claim ID | Refused | No claim ID; the write is accepted |
| Client sends forged identity headers | Overwritten by the gateway; refused | Actor name is whatever the client reports |
| Owner disappears | Another thread took over after waiting 18 and 26 seconds on a 15-second lease (two runs) | By convention, from a note |
| Old owner submits after a takeover | Refused | Accepted |
| Dependent work before approval | Task does not exist yet | By convention |
| Agent takes a task reserved for a person | Refused | By convention |
| Reviewer rejects with feedback | Task reopens; the next worker sees the feedback | By convention |
| External link handed over | Kept in the work item's history, but absent from the retry worker's task context | Evidence link on the task |
| Lease expires while the server is stopped | Recovered after restart | Not applicable |
| Postgres backup restored to a new database | Same work item content | Not tested |
| **Result submitted "without proof"** | **Accepted** | `check_evidence` can contradict it |

Idle memory was about 24 MiB for Kairos and 12 MiB for the gateway.

**beads.** Ten local processes raced for one task: one won, a lease was recorded, and the dependent task stayed out of the ready list. Its remote path was not run, because the shared token cannot tell threads apart.

### Not shown

- Real Amp tokens or hosted Orbs.
- Cloud Run or Neon. Kairos recovers leases with a background timer, which may pause when Cloud Run limits CPU between requests. Recovery also runs at startup.
- How people sign in. The test made the person's calls directly to Kairos inside the trusted boundary.
- Kairos upgrades, long-term operation, or a security review of its code.

## Three architectures

| | A. Extend the Hub | B. Coordinator plus Hub | C. Coordinator, Hub reduced to checks |
| --- | --- | --- | --- |
| New Klaridata code | Postgres store, HTTP server, verified identity, exclusive claims | None for the trial; configuration only | A new standalone checker, and a new home for cases and decisions |
| Owns tasks and claims | Hub | Coordinator | Coordinator |
| Owns objectives, decisions and evidence | Hub | Hub | Coordinator, partly |
| Main risk | Rebuilding and maintaining what exists | Dependence on an alpha; two places to look | Losing decision history and replay before a replacement is proven |
| Reversible | Yes, at the cost of the code | Yes: stop the trial and export Postgres | Hard |

**B is the simplest option that meets the need.** C may follow if the trial shows that nobody opens Hub cases. A is the fallback if Kairos and Axle both fail.

### How B works

1. Agents claim and submit work in the coordinator. Work that already lives in GitHub or another tracker stays there.
2. Steps that matter require a human review. Before approving, the reviewer has the Hub check the result in the system that owns it.
3. The Hub case keeps the objective, decisions and checked evidence, and links to the work item. It does not copy task status.

This needs no integration code. The Hub can stay local during the trial, so hosted agents would not read Hub cases directly. If they turn out to need that, remote read access to the Hub is a smaller project than option A.

### Deployment and cost

The proposed shape is one Cloud Run service with two containers, the gateway receiving traffic and Kairos reachable only from it, plus a separate Neon database. Kairos must never be exposed directly in this mode, because it trusts the identity headers it receives. At trial volume this may fit both providers' free allowances, for about $0 to $5 a month. That is an estimate: existing usage of those allowances has not been checked, and Cloud Run's free tier is shared across a billing account.

## Attestation

**Do not build signed or tamper-evident history now.** A signature shows who made a claim and that it has not changed. It does not show that the claim is true, which is what `check_evidence` tests.

| Need | Existing option |
| --- | --- |
| Statement format for a check result | [in-toto attestations](https://github.com/in-toto/attestation) |
| Signing and a public transparency log | [Sigstore cosign](https://github.com/sigstore/cosign) and [Rekor](https://github.com/sigstore/rekor); a public log is unsuitable for private business facts |
| A private transparency log | [Tessera](https://github.com/transparency-dev/tessera) |
| Signed records of agent tool calls | [Agent Receipts](https://github.com/agent-receipts/obsigna): Apache-2.0, early |

These were surveyed, not run. If an outside party ever needs to check our history, start with an in-toto statement signed by an existing tool.

## Next

1. The maintainer chooses A, B or C.
2. For B, settle how people sign in, then request approval for the exact cloud resources.
3. Run the trial with two hosted Orbs and one person on synthetic work.
4. **Keep Kairos only if** no task ever has two valid owners, a real Amp identity is recorded on each claim, an abandoned task recovers after the service has scaled to zero, a backup restores, one upgrade succeeds, and the maintainer finds the review step usable. Otherwise test Axle or return to A.
