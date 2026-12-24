# 3. Keep MCP transport separate from domain logic

Status: Accepted (2026-12-24)

## Context

MCP is the first way clients reach the hub, but connectors, HTTP transports, and command-line tools will follow.

## Decision

The domain (`src/domain`) has no MCP imports. `src/mcp/server.ts` defines tool schemas and maps each tool to one `Hub` method; it holds no business rules. Milestone 1 ships the stdio transport only.

## Consequences

- Domain tests run without MCP; MCP tests cover only the mapping and the protocol.
- Adding Streamable HTTP later means a new entry point, not a domain change.
- Tool input schemas and domain schemas overlap; the domain schemas stay authoritative.

## Alternatives considered

- Implementing logic in tool handlers: less code now, but every new transport would duplicate it.
