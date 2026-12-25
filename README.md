# Klaridata Hub

**Minimal, open-source infrastructure for AI-assisted business operations.**

Klaridata is an exploration of a headless control plane for humans, AI agents and existing business systems.

Bring your own AI, tools, interfaces and infrastructure. Klaridata helps them work together around shared business objectives, persistent operational context and verifiable outcomes.

## Why Klaridata?

AI agents are becoming increasingly capable, but accomplishing real business objectives often requires working across multiple systems, people, tools and sessions.

Connecting more tools is only part of the solution. We also need to understand:

- What are we trying to accomplish?
- What has already been done, and why?
- Which capabilities are available, and how can they work together?
- What requires human intervention?
- How do we know the intended outcome was achieved?
- How can successful strategies be reused?

Klaridata explores these problems without imposing another user interface, replacing existing systems or tying organizations to a particular AI provider.

## Philosophy

- **Headless by design.** Users choose how they communicate, manage and visualize their work.
- **Open-source first.** Integrate existing solutions before building new ones.
- **Minimalism.** Build only what demonstrates practical value.
- **Federation over duplication.** Respect existing sources of truth.
- **Agent independence.** Complement native agent memory, skills and conversation history.
- **Evidence over assertions.** A successful tool invocation does not necessarily mean a successful business outcome.
- **Earned opinions.** Let real-world experiments determine which conventions and abstractions belong in the project.

## The Hub

Klaridata Hub is the first component of this vision: a lightweight MCP server providing persistent operational context across agents, sessions and tools.

It represents long-lived business objectives through cases, tasks, decisions and evidence, with an append-only event history and support for independently checking specific claims against external systems.

The Hub is deliberately small. It is not an AI assistant, MCP gateway, project management platform, credential manager or workflow engine.

## Project status

Klaridata is an early, experimental open-source project being developed through practical use, research and integration experiments.

The current implementation runs locally using Node.js, SQLite and MCP. It is intended for synthetic or non-sensitive information.

Read the [security limitations](docs/security.md) before using it with real business data.

See the [vision](docs/vision.md), [architecture](docs/architecture.md) and [roadmap](docs/roadmap.md) for more information.

## What it does

- **Cases** represent long-lived business objectives.
- **Tasks** belong to a case and move through `todo`, `in_progress`, `blocked`, `done`, and `cancelled`.
- **Decisions** record what was decided and why. A decision is never edited; a new decision supersedes it.
- **Evidence** links a case, task, or decision to supporting material such as a commit, document, or URL. The hub stores the reference, not the content, and marks it as *reported* because nothing has checked it. Evidence can name the call it claims (tool, object, and argument hash), and the hub can check it by reading the object back from its system of record; see [Check evidence](#check-evidence).
- **Events** record every change with a per-case version. Current state, and the state at any earlier version or time, is rebuilt by replaying events.

## Install

Requires Node.js 22.13 or later (the hub uses the built-in `node:sqlite` module).

```sh
git clone https://github.com/klaridata/hub.git
cd hub
npm install
npm run build
```

The package is not published to npm yet.

## Run

```sh
node dist/cli.js serve                  # MCP server on stdio
node dist/cli.js seed-roadmap           # create the Klaridata roadmap case
node dist/cli.js serve --db ./hub.sqlite
```

The database defaults to `~/.klaridata/hub.sqlite`. Override it with `--db` or the `KLARIDATA_HUB_DB` environment variable. Several clients can use the same database at once; each starts its own server process.

## Configure an MCP client

Use the absolute path to `dist/cli.js` in your checkout.

Claude Desktop (`claude_desktop_config.json`), Cursor (`.cursor/mcp.json`), and other clients that use the `mcpServers` format:

```json
{
  "mcpServers": {
    "klaridata": {
      "command": "node",
      "args": ["/path/to/hub/dist/cli.js", "serve"]
    }
  }
}
```

Amp (`settings.json`):

```json
{
  "amp.mcpServers": {
    "klaridata": {
      "command": "node",
      "args": ["/path/to/hub/dist/cli.js", "serve"]
    }
  }
}
```

Claude Code:

```sh
claude mcp add klaridata -- node /path/to/hub/dist/cli.js serve
```

## Tools

| Tool | Purpose |
| --- | --- |
| `list_cases` | List cases with version and task counts. |
| `create_case` | Create a case for a long-lived objective. |
| `get_case_context` | Get a case's tasks, decisions, and evidence, now or `as_of_version` / `as_of_time`. |
| `get_history` | List a case's events, optionally within a version range. |
| `add_task` | Add a task (starts as `todo`). Returns its ID, such as `T1`. |
| `set_task_status` | Change a task's status with an optional note, or pass the current status with a note to record progress. |
| `record_decision` | Record a decision with rationale, alternatives, and an optional decision it supersedes. |
| `link_evidence` | Link a commit, file, document, URL, or note to the case, a task, or a decision, optionally with the `invocation` it claims. |
| `check_evidence` | Read an object back through the configured read-only connection and record the check on an evidence item. |

Write tools accept `actor`, a free-text name stored as reported, and `expected_version`, which rejects the write if the case changed since you read it.

## Check evidence

`check_evidence` (and `node dist/cli.js check-evidence`) reads an object from its system of record inside the hub process and records what it saw as an `evidence.checked` event ([ADR 0006](docs/adr/0006-checked-evidence.md)). The hub connects as an MCP client over stdio to a read-only server you configure. Without that configuration the tool returns an error and records nothing.

Configure the connection in `~/.klaridata/checker.json`, or point `--checker` or `KLARIDATA_HUB_CHECKER` at another file. This example starts a Toolport gateway restricted to read tools by its `checker` profile:

```json
{
  "command": "/opt/toolport/toolport-gateway",
  "args": [],
  "env": {
    "TOOLPORT_DATA_DIR": "/home/me/.toolport-checker",
    "TOOLPORT_REGISTRY": "/home/me/.toolport-checker/registry.json",
    "TOOLPORT_PROFILE": "checker"
  },
  "via": "toolport_call_tool",
  "read_tools": {
    "bank__get_payment": { "object_args": ["payment_id"], "not_found": ["Unknown payment"] },
    "accounting__get_invoice": { "object_args": ["invoice_id"] }
  }
}
```

- `command`, `args`, `env`: how to start the server. The server gets `env` plus a minimal environment such as `PATH` and `HOME`, not the rest of the hub's environment.
- `read_tools`: the only tools the hub will call. Any other tool is refused before the hub connects.
  - `object_args`: the arguments that together identify the object, in order. Name all of them: for a GitHub release, `["owner", "repo", "tag"]`, or a tag in another repository could confirm the claim.
  - `not_found` (optional): texts in the tool's error that mean the object does not exist. Such a read is `contradicted`; any other error is `unreachable`. Some systems, GitHub included, also say "not found" when the checker may not see the object, so give the checker access to everything it checks.
- `via` (optional): a gateway tool that calls the others, for gateways such as Toolport whose lazy discovery exposes tools as `<server>__<tool>` behind `toolport_call_tool`.

The allowlist is a second line of defence. Make the server itself read-only: with Toolport, give the checker its own data directory and registry whose profile's `toolScope` lists only read tools, set `"codeMode": false`, and select it with `TOOLPORT_PROFILE`. Do not share Toolport's HTTP gateway with other clients for this, because its router intersects the tool scopes of all profiles.

A check names the read and a predicate. The predicate maps dot-separated field paths in the read's result to the values they must have:

```sh
node dist/cli.js check-evidence <case_id> E1 --tool bank__get_payment \
  --args '{"payment_id":"PMT-0001"}' --expect '{"payment.status":"executed"}'
```

When the evidence has an `invocation`, the read's `object_args` values joined with `/` must equal its `object_ref`, such as `klaridata/hub/v0.1.0`, so a check reads the object the claim is about. A numeric ID matches its text form. The hub refuses any other read before connecting and records nothing. Evidence without an `invocation` can be checked with any read.

The result is `confirmed` when every field has exactly that value (`1` does not equal `"1"`), `contradicted` when any differs or is missing or the object does not exist (`object_missing`), and `unreachable` when the read gave no answer: the server could not start, timed out after 20 seconds, or returned another error. The check stores the read's arguments, the predicate, and only the fields the predicate names. Use object references as arguments and name only fields that are not sensitive.

`contradicted` means the claim was not true when it was checked, not that the action failed. A result that is still pending, such as a payment that is accepted but not yet executed, shows this way too. The hub cannot know which values mean pending in another system, so read the observed value before you treat it as a failure, and check again later instead of repeating the action.

Each evidence item shows its `latest_check` and `observed_result`, the result of the latest check that reached the system. A `done` task gets `contradicted_evidence` while any of its evidence was last observed contradicted. The hub does not schedule checks; re-run `check-evidence` from cron or an agent schedule.

## Skills

[`skills/verified-outcomes`](skills/verified-outcomes/SKILL.md) tells an agent how to decide what done means, check it with `check_evidence`, and look again before closing a case. To use it, copy the folder into your client's skills directory, such as `~/.claude/skills/` for Claude Code.

[`skills/shared-documents`](skills/shared-documents/SKILL.md) tells an agent where a document it wrote should live so other agents can read it from Git, how to publish a non-sensitive assessment in `docs/assessments/`, and how to link the published revision to a Hub case.

[`skills/delegated-work`](skills/delegated-work/SKILL.md) tells agents and people who share a case how to find ready work, claim a task without taking it from someone else, record what it depends on and what done means, ask a person when blocked, and hand off with links to the work.

## Develop

```sh
npm test          # builds, then runs unit and MCP integration tests
npm run typecheck
```

See [AGENTS.md](AGENTS.md) for development guidelines and [docs/adr](docs/adr) for architectural decisions.

## Development through experimentation

Klaridata evolves through dogfooding and experiments rather than a predetermined feature backlog.

Areas of exploration include:

- Interoperability with existing MCP gateways.
- Shared operational context across independent agents and humans.
- Portable skills and reusable operational strategies.
- Evidence checking against authoritative systems.
- Resumable operations involving human approval.
- Reproducible provisioning of open-source tools and infrastructure.

These are research directions, not commitments to build new components.

When an existing tool adequately solves a problem, we prefer to adopt it. When an experiment reveals a recurring gap, we explore the smallest useful addition to Klaridata.

The core should grow more slowly than the ecosystem around it.

## Contributing

Contributions, integration experiments, alternative approaches and constructive criticism are welcome.

We are particularly interested in real operational problems, existing open-source solutions and evidence of what works in practice.

Sometimes the best contribution is discovering that a proposed feature does not need to be built.

## License

[Apache-2.0](LICENSE)
