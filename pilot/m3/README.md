# M3 evidence pilot (synthetic data)

Scaffolding for the M3 evidence pilot, which ran before any M3 code was written. It is not product code and `src/` does not depend on it. All data is synthetic. The results are in the "M3 pilot results" artifact; `results/` holds the raw checker output behind it.

## Contents

- `mocks/`: MCP servers for the bank (`bank.mjs`), accounting ledger (`accounting.mjs`) and document store (`docs.mjs`), with delayed failures. They keep state in `$M3_WORLD`.
- `seed.mjs`: builds the synthetic world, including each invoice's hidden fate: rejected, reversed, timeout, late booking or amount mismatch.
- `setup-gateway.sh`: seeds a fresh world and writes two Toolport registries.
- `setup-cases.mjs`, `operator-brief.md`, `brief.sh`: create the Hub cases and the operator agents' brief.
- `process-template.json`: the write→read pairings and outcome criteria, frozen before the first case.
- `check.mjs`: the checker. It matches claims to audit rows, reads state back, evaluates criteria and writes Hub notes.
- `h6-concurrency.mjs`: the concurrent-call matching test.
- `analyze.mjs`: aggregates `results/`.
- `bin/tp.mjs`: command-line MCP client for a gateway.
- `bin/gw.mjs`: the same client as a library.

## Start the mocks and the two gateways

Prerequisites: Node.js 22.13 or later, and `jq` and `openssl` on the PATH. Run everything from the repository root.

1. Install dependencies and build the Hub. The mocks use the repository's `@modelcontextprotocol/sdk` and `zod`, and the gateways start the Hub from `dist/cli.js`.

   ```sh
   npm install && npm run build
   ```

2. Get the Toolport standalone gateway, v2.4.8. It needs glibc 2.35 or later and libdbus.

   ```sh
   mkdir -p /tmp/tp && cd /tmp/tp
   gh release download v2.4.8 -R tsouth89/toolport -p 'toolport-gateway-linux-x86_64.tar.gz*'
   sha256sum -c toolport-gateway-linux-x86_64.tar.gz.sha256
   tar -xzf toolport-gateway-linux-x86_64.tar.gz && cd -
   ```

3. Seed the world and write the registries. This wipes and recreates `/tmp/m3world`, `/tmp/m3gw` and `/tmp/m3gw-check`, and generates fresh bearer tokens in `/tmp/m3world/{operator,checker}.token`.

   ```sh
   pilot/m3/setup-gateway.sh
   ```

4. Start both gateways. Each runs in the foreground. In an orb, wrap each command with `amp orb service start <name> --command '...'`.

   ```sh
   # Operator gateway on port 8765: every tool.
   TOOLPORT_DATA_DIR=/tmp/m3gw TOOLPORT_REGISTRY=/tmp/m3gw/registry.json /tmp/tp/toolport-gateway --http 8765
   # Checker gateway on port 8766: read-only bank and ledger tools only, via toolScope.
   TOOLPORT_DATA_DIR=/tmp/m3gw-check TOOLPORT_REGISTRY=/tmp/m3gw-check/registry.json /tmp/tp/toolport-gateway --http 8766
   ```

   Check that both are up: `curl -s localhost:8765/healthz` and `curl -s localhost:8766/healthz` should each return 200.

   **The checker needs its own instance.** Toolport's shared HTTP router intersects every profile's `toolScope`, so on a single gateway a read-only profile would make every client read-only.

   Each gateway spawns the mocks and the Hub (`dist/cli.js serve --db /tmp/m3world/hub.sqlite`) over stdio, and writes `audit.jsonl` in its data directory.

5. Try them out:

   ```sh
   TP_TOKEN_FILE=/tmp/m3world/operator.token node pilot/m3/bin/tp.mjs call toolport_search_tools '{"query":"payment"}'
   TP_URL=http://127.0.0.1:8766/mcp TP_TOKEN_FILE=/tmp/m3world/checker.token \
     node pilot/m3/bin/tp.mjs call toolport_call_tool '{"name":"bank__get_statement","arguments":{}}'
   ```

   With lazy discovery, tools appear as `<server>__<tool>` behind `toolport_call_tool`.

To run a mock without a gateway, start it directly: `M3_WORLD=/tmp/m3world node pilot/m3/mocks/bank.mjs`. It speaks MCP on stdio.

## Simulated time

The mocks read the business date from `/tmp/m3world/clock.json`, as `{"today":"2027-01-04"}`. Delayed failures appear as the date advances:

- A rejection appears the next day.
- A reversal appears two days after execution.
- A late booking posts three days after the match.

`brief.sh <case_no>` sets the clock to that case's day. To set the date by hand, edit `clock.json`.

## Optional: rerun the pilot cases

```sh
node pilot/m3/setup-cases.mjs   # Hub cases and per-case operator wrappers in pilot/m3/run/ (ignored by git)
node pilot/m3/check.mjs <phase> <case_no...>
node pilot/m3/analyze.mjs
```
