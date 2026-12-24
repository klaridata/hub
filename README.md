# Klaridata Hub

Klaridata Hub gives AI agents persistent operational context: long-lived cases with their tasks, decisions, and evidence, recorded as an append-only event history that any MCP client can read and extend across sessions.

This is an early local prototype. It runs on your machine, stores data in one SQLite file, and is meant for synthetic or non-sensitive information. Read [Security limitations](docs/security.md) before using it with real data.

Klaridata complements AI providers instead of competing with them: it works with any MCP client and keeps operational state independent of the model you use. See [Architecture](docs/architecture.md) for how it works and [Roadmap](docs/roadmap.md) for what comes next.

## What it does

- **Cases** represent long-lived business objectives.
- **Tasks** belong to a case and move through `todo`, `in_progress`, `blocked`, `done`, and `cancelled`.
- **Decisions** record what was decided and why. A decision is never edited; a new decision supersedes it.
- **Evidence** links a case, task, or decision to supporting material such as a commit, document, or URL. The hub stores the reference, not the content, and marks it as *reported* because nothing has checked it.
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
| `set_task_status` | Change a task's status with an optional note. |
| `record_decision` | Record a decision with rationale, alternatives, and an optional decision it supersedes. |
| `link_evidence` | Link a commit, file, document, URL, or note to the case, a task, or a decision. |

Write tools accept `actor`, a free-text name stored as reported, and `expected_version`, which rejects the write if the case changed since you read it.

## Develop

```sh
npm test          # builds, then runs unit and MCP integration tests
npm run typecheck
```

See [AGENTS.md](AGENTS.md) for development guidelines and [docs/adr](docs/adr) for architectural decisions.

## License

[Apache-2.0](LICENSE)
