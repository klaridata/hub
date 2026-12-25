---
title: Coordination alternatives assessment
date: 2026-12-25
status: current
source: Claude Code session, 2026-12-25 (private)
source_thread: Claude Code session, 2026-12-25 (private)
hub: Remote Hub and adaptive provisioning, tasks T12 and T17, decision D4
---

# Coordination alternatives assessment

**Recommendation: keep option B (an existing coordinator, with the Hub for business context and evidence checks), but run the cloud trial with beads instead of Kairos.** Kairos becomes the fallback. The maintainer approved this switch on 2026-12-25 (D4, replacing D2). It covers a trial, not a permanent direction, and no cloud resource has been approved. The first version of this assessment recommended Kairos and set beads aside because its shared token cannot tell callers apart. A deeper test showed that configuration solves that.

Unmodified [beads v1.4.2](https://github.com/gastownhall/beads/tree/581c4b783230bee1a89d4f4818922f19881697cc) behind unmodified [agentgateway v1.8.1](https://github.com/agentgateway/agentgateway/tree/b22a72a024a29699b559ea8df2deb32c7bcb4ccf) met every criterion Kairos met, over both MCP and beads' own command line, with a verified identity per agent thread. No fork or custom service was needed.

There are two costs:

- **The gateway rules become part of the security boundary.** Kairos enforces ownership and human approval itself. Beads compares names it is given and lets any caller bypass its checks, so the rules must be retested at each beads upgrade.
- **Beads needs an always-on server with a disk.** It cannot scale to zero as Kairos might. On Google Cloud that means a small VM, at roughly $0 to $10 a month.

Neither tool checks whether a reported result is true. That is still the Hub's distinct part.

## What was compared

Findings come from source code and project metadata read on 2026-12-25. Only Kairos and beads were run. [Beads as the coordinator](#beads-as-the-coordinator) has the detail behind the beads row.

| Project | License | Remote MCP and authentication | Claims and recovery | Fit |
| --- | --- | --- | --- | --- |
| [Kairos](https://github.com/ScienJus/kairos/tree/8efd58cb6a143f2a7f0672caf88d93252f875796) | Apache-2.0 | Stateless Streamable HTTP; bearer tokens or trusted headers; no external token issuer | Exclusive, leased, old owner locked out | **Fallback.** Postgres or SQLite, human tasks and reviews, not tied to code. Alpha, two contributors, three stars |
| [beads](https://github.com/gastownhall/beads/tree/581c4b783230bee1a89d4f4818922f19881697cc) | MIT | HTTP API with one shared token; its own MCP server is local only. A gateway adds remote MCP and identity | Exclusive, five-minute lease; old owner locked out by name | **Trial.** About 29,800 stars and regular releases. Needs a Dolt server; the Postgres backend was removed |
| [taskgraph](https://github.com/BudEcosystem/taskgraph/tree/679ae68d92afb6a7b8503762f656dd89b0d6483e) | Apache-2.0 | No authentication found | Atomic claim, heartbeat recovery | SQLite only; not safe to expose as it is |
| [llm-bus](https://github.com/danieldoderlein/llm-bus/tree/6bc3b4ff38026f987c9231997ac4e8d096977a84) | AGPL-3.0 engine, MIT kit | Stateless HTTP with OAuth | Task states and dependencies; leases cover shared surfaces, not tasks | Its README calls the open repository an older version of the hosted engine |
| [Plane](https://github.com/makeplane/plane/tree/6f1405541db8882ba343e8cf428ad1f56568735c) | AGPL-3.0 | Separate MCP server, not evaluated | Assignees; no claim lease found in the issue model | Strong tracker for people, but about 13 services to self-host |
| [Axle](https://github.com/ReyemTech/axle/tree/5820402f6cea789d6aa9a52578a5a2e829157a70) | Elastic License 2.0 | Streamable HTTP, bearer tokens | Leases with an epoch, plan approval | Close to Kairos, but not open source and focused on code. Worth testing if Kairos also fails and the license is acceptable |

Also found: workstream-mcp and agentcollab, both new and without stars, and mcp_agent_mail, which covers messages and file leases rather than business tasks.

## Kairos experiment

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

### Not shown for Kairos

- Real Amp tokens or hosted Orbs.
- Cloud Run or Neon. Kairos recovers leases with a background timer, which may pause when Cloud Run limits CPU between requests. Recovery also runs at startup.
- How people sign in. The test made the person's calls directly to Kairos inside the trusted boundary.
- Kairos upgrades, long-term operation, or a security review of its code.

## Beads as the coordinator

### What was tested

Dolt 2.6.0 and `bd serve` ran in one container on a private network. The gateway was the only way in. MCP clients connected through its published port. The unmodified `bd` command line connected over TLS from a separate network that could not reach beads. Tokens were signed by test keys: one issuer shaped like Amp workload identity, one standing in for a company sign-in for people. All data was synthetic.

The gateway does four things, all in configuration:

1. **Identity.** It checks the token, then overwrites `actor` in every write with the user and thread, or the person. This covers MCP and `bd connect`, because MCP calls pass through the same route.
2. **Ownership.** It refuses `force` options and bulk operations from agents, and makes status changes, reassignments and releases conditional on being the current holder.
3. **People-only work.** Before a write, it asks beads for the issue's type and labels, and refuses agents on approval gates and on issues labelled `human`.
4. **MCP.** It turns beads' OpenAPI document into 17 tools. The document had to be cut from 656 KB to 19 KB first; the full tool list for those 17 tools was 138 KB.

Beads' maintainers expect this pattern: their source and changelog describe behavior behind "a gateway that stamps the caller's verified subject", which is how their hosted product works.

### Results against the Kairos criteria

| Criterion | Beads behind agentgateway | Kairos behind agentgateway |
| --- | --- | --- |
| Missing, expired, wrong-audience, wrong-key or other-workspace token | All refused | Refused (wrong key not tested) |
| Ten threads claim one task | 1 wins | 1 wins |
| Another thread closes, releases, renews or reassigns the owner's task, naming the owner | All refused | Refused |
| Client sends a forged identity | Overwritten in the body; identity headers ignored | Overwritten; refused |
| Owner disappears | Taken over at 300 seconds, once another caller asked for expired leases to be released | 18 and 26 seconds on a 15-second lease |
| Old owner submits after a takeover | Refused | Refused |
| Dependent work before approval | Hidden from the ready list. An agent can still claim it by ID, but cannot close it | Task does not exist yet |
| Agent takes a person's task or resolves an approval | Refused by the gateway rules, in ten variants | Refused by Kairos |
| Reviewer rejects with feedback | A person reopens the task and must also clear the old assignee; the next worker sees the feedback | Task reopens; feedback visible |
| Link handed over | Visible to the next worker as a comment | Missing from the retry worker's context |
| Lease expires while the server is stopped | Recovered after restart. After a forced kill the server was ready in 0.8 seconds and the last write had survived | Recovered after restart |
| Backup restored to a new server | Same issues and revisions | Same content |
| Upgrade | 1.3.4 to 1.4.2 kept claims and blockers. It needs an explicit command and is one-way | Not tested |
| **Result submitted "without proof"** | **Accepted** | **Accepted** |

Ten agents claiming ten different tasks all succeeded in ten calls. The Hub needed 48 calls, and one agent gave up.

**What beads allows without the gateway rules.** With only the shared token, a second caller closed another's task by using the owner's name, by using `force`, and by changing the status directly, and also resolved a human approval gate. Never expose `bd serve` or its Dolt server directly.

**Two faults the first run exposed.** Both were fixed in configuration, and both show why the rules need their own tests:

- A non-owner could release a claim by naming the owner as the expected assignee.
- The gateway returned beads' refusals to MCP clients marked as successes, so ten agents each appeared to win one claim. This is a deliberate choice in agentgateway for 4xx replies.

Agents can still edit the text of a task they do not hold, including its acceptance criteria, unless a rule forbids it.

### The other parts reviewed

| Area | Finding |
| --- | --- |
| `bd serve` | HTTP API for claim, lease, close, dependencies, memory and events. No TLS, and a shared token by design |
| `bd connect` | Marked experimental. Claim, close, comments, gates, memory and export worked remotely. `history`, `diff` and starting a workflow did not |
| Shared and remote Dolt servers | `bd serve` permanently refuses beads' embedded database, so a Dolt server is required. Direct SQL access skips every rule. Per-user SQL grants were not tested |
| beads MCP server | Read, not run: local stdio only, with one actor per process, so it cannot attribute remote callers |
| Approval gates | Human, timer, GitHub run, GitHub pull request and bead gates. Only human gates were tested. A scheduled `bd gate check` must close the automatic ones |
| External dependencies | A task in one project waited for a capability shipped by another, on the same server |
| Reusable workflows | A formula with variables, an approval gate and a person's step worked when started on the server |
| Several projects | Two projects on one Dolt server behind one gateway, with access per project taken from the token |
| Work that is not code | Nothing requires source code, but each workspace is a Git folder on the server, and command-line clients need a local folder |

### Architectural limits and missing pieces

| Limit | Kind |
| --- | --- |
| Needs one always-on Dolt process with a disk; no Postgres, so no Neon | **Architectural** |
| No notion of an authenticated caller; ownership is a name comparison | **Architectural**, by design; the gateway supplies it |
| Results are recorded, not checked | **Architectural** for our purpose; the Hub covers it |
| Remote MCP, identity, people-only work | Configuration, tested here |
| Releasing expired leases and checking gates | Configuration: a timer |
| Issue history over HTTP | Missing adapter; open upstream as [#8855](https://github.com/gastownhall/beads/pull/8855) |
| Starting a workflow over HTTP | Missing adapter; start it on the server until then |
| Lease fixed at five minutes in the released program | Small upstream change. Until then agents must renew, or takeovers must allow a longer grace period |

### Could beads replace more of the Hub?

Most of the record keeping, but not the evidence checks.

| Hub function | Beads |
| --- | --- |
| Tasks, dependencies, blockers, claims | Yes, and enforced rather than by convention |
| Decisions that supersede each other | Yes, as a built-in `decision` type. Rationale and alternatives are free text |
| Context shared across agents | Yes: shared memories, and `bd prime` for session start |
| Who changed what | Partly. The default audit table is excluded from Dolt's version history and from pushes, though full backups include it. In the test, one SQL statement changed an approver's name and Dolt's history held no original |
| Versioned history | Partly. An opt-in setting records each revision with its actor in versioned tables. It covers only issues created after it is turned on, and allows one writer at a time |
| A whole case as it was at a past version | Only with SQL on the server |
| Checking a result in the system that owns it | No. GitHub gates read pull request and workflow state only |

If the trial succeeds, the Hub could shrink towards option C: a checker that reads the result and resolves a beads gate only when the check is confirmed. That would be an adapter, not a new coordinator. Do not migrate cases or decisions before the trial shows that beads' history is good enough.

## Three architectures

| | A. Extend the Hub | B. Coordinator plus Hub | C. Coordinator, Hub reduced to checks |
| --- | --- | --- | --- |
| New Klaridata code | Postgres store, HTTP server, verified identity, exclusive claims | None for the trial; configuration and its tests | A checker that resolves gates, and a new home for cases and decisions |
| Owns tasks and claims | Hub | Coordinator | Coordinator |
| Owns objectives, decisions and evidence | Hub | Hub | Coordinator, partly |
| Main risk | Rebuilding and maintaining what exists | Gateway rules that drift from beads' API; two places to look | Losing decision history and replay before a replacement is proven |
| Reversible | Yes, at the cost of the code | Yes: stop the trial and export | Hard |

**B is still the simplest option that meets the need.** Beads makes C more realistic than Kairos did, because it also has decisions, memory and history.

### Beads or Kairos

| | Beads | Kairos |
| --- | --- | --- |
| Adoption and upkeep | About 29,800 stars, a company behind it, frequent releases. Also about 1,100 open issues, and versions 1.2.0 and 1.2.1 were published by accident | Three stars, two contributors, alpha |
| Ownership and approvals | In our gateway rules | In the product |
| Gateway configuration | About 60 lines of rules, plus the trimmed API document | About 30 lines |
| Hosting | Always-on VM with a disk | Cloud Run and Neon, not yet tested |
| Memory when idle or lightly used | About 330 MiB, plus 30 MiB for the gateway | About 24 MiB, plus 12 MiB |
| Useful beyond coordination | Decisions, memory, history, workflows, a command line for people | Work items and reviews |

Beads is preferred because the weakness is in configuration we can test and change, while Kairos's weakness is whether the project continues. If the rules prove hard to maintain, that preference reverses.

### How B works

1. Agents claim and submit work in the coordinator. Work that already lives in GitHub or another tracker stays there.
2. Steps that matter require a human approval gate. Before approving, the person has the Hub check the result in the system that owns it.
3. The Hub case keeps the objective, decisions and checked evidence, and links to the work item. It does not copy task status.

This needs no integration code. The same gateway can also serve the unmodified Hub remotely, so hosted agents can read its cases. The Kairos rehearsal reports this working; it was not repeated with beads. On a VM the Hub's SQLite file could sit on the same disk as beads, which would avoid the replica that a Cloud Run deployment needs.

### Deployment and cost

| Option | Monthly cost | Assessment |
| --- | --- | --- |
| **One small VM** with the gateway, `bd serve` and Dolt | About $0 if the free `e2-micro` is unused, otherwise about $6 for the VM and under $1 for the disk. A public IPv4 address may add about $3.65 | **Proposed.** We own patching, TLS, backups and two timers. The free VM exists only in three US regions |
| Gateway on Cloud Run, beads on a private VM | About the same | Managed HTTPS, but two deployments and a private network path |
| Cloud Run only | About $0 to $5 | Not recommended. There is no local disk, and restoring from a pushed copy loses leases and the audit table |
| Hosted Dolt | From about $50 | More than the trial needs |
| Beads Cloud, the maintainers' hosted service | Free for up to 3 users and 3 projects, then $40 per user | Early access, not tested. It records one identity per API key, so separate threads are [not yet told apart](https://github.com/gastownhall/gascity/issues/10101) |
| Kairos on Cloud Run and Neon | About $0 to $5 | The fallback |

These are estimates from public pages: [Google Cloud free tier](https://docs.cloud.google.com/free/docs/free-cloud-features), [third-party VM prices](https://www.economize.cloud/resources/gcp/pricing/compute-engine/e2-micro/), [a third-party note on the address charge](https://leanopstech.com/blog/gcp-e2-micro-free-tier/), [Hosted Dolt](https://www.dolthub.com/docs/products/hosted/notable-features) and [Beads Cloud](https://gascity.com/). Existing usage, and whether the free allowance is already taken, has not been checked.

An `e2-micro` is enough for a few agents but has little headroom. Limited to a quarter of a CPU, its sustained share, only 3 or 4 of 10 simultaneous claims finished within the gateway's 10-second limit. At half a CPU all 10 finished, in 6 seconds. The real VM can briefly use more. The next size up, `e2-small`, costs about $12.

Both `bd` and Dolt send usage metrics by default. Turn both off.

### Not shown for beads

- Real Amp tokens, hosted Orbs, or a real sign-in for people.
- Any cloud host, real network latency, or operation beyond a few minutes.
- How well agents follow the workflow. Scripted clients made the calls.
- A security review of the gateway rules. They were tested against the attacks we thought of.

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

1. Revise the trial plan for beads. A Kairos rehearsal was already written and has to be redone.
2. Put the gateway rules and their tests in the lab repository, so CI runs them against each new beads version.
3. Check existing cloud usage, choose how people sign in, then request approval for the exact resources.
4. Run the trial with two hosted Orbs and one person on synthetic work.
5. **Keep beads only if** no task ever has two valid owners, a real Amp identity is recorded on each claim, an abandoned task recovers without a person's help, a backup restores, one upgrade passes the rule tests without rework, and the maintainer finds approvals and upkeep acceptable. Otherwise try Kairos under the same conditions, or return to A.
