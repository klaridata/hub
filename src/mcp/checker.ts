import { existsSync, readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { Scalar } from "../domain/events.js";
import { HubError, type EvidenceReader, type ReadOutcome } from "../domain/hub.js";

/**
 * The read-only connection the user configures on the machine. The hub starts
 * `command` over stdio for each check and calls only tools in `read_tools`.
 * Each names the arguments that identify the object it reads, and optionally
 * the error texts by which the system says that object does not exist.
 * `via` names a gateway's call tool, such as Toolport's `toolport_call_tool`,
 * when its tools are reachable only through it.
 */
const configSchema = z
  .object({
    command: z.string().min(1),
    args: z.array(z.string()).default([]),
    env: z.record(z.string(), z.string()).default({}),
    read_tools: z
      .record(
        z.string().min(1),
        z.object({ object_args: z.array(z.string().min(1)).min(1).max(10), not_found: z.array(z.string().min(1)).default([]) }).strict(),
      )
      .refine((tools) => Object.keys(tools).length > 0, "Name at least one read tool"),
    via: z.string().min(1).optional(),
  })
  .strict();

const TIMEOUT_MS = 20_000;

/** Reads through an MCP server over stdio, as configured in a JSON file read at each check. */
export class McpEvidenceReader implements EvidenceReader {
  constructor(private readonly configPath: string) {}

  objectArgs(tool: string): string[] {
    return this.readTool(this.loadConfig(), tool).object_args;
  }

  async read(tool: string, args: Record<string, Scalar>): Promise<ReadOutcome> {
    const config = this.loadConfig();
    const { not_found } = this.readTool(config, tool);
    const transport = new StdioClientTransport({
      command: config.command,
      args: config.args,
      env: { ...getDefaultEnvironment(), ...config.env },
      stderr: "ignore",
    });
    const client = new Client({ name: "klaridata-hub-checker", version: "1" });
    try {
      await client.connect(transport, { timeout: TIMEOUT_MS });
      const call = config.via ? { name: config.via, arguments: { name: tool, arguments: args } } : { name: tool, arguments: args };
      const result = await client.callTool(call, undefined, { timeout: TIMEOUT_MS });
      const text = (result.content as { type: string; text?: string }[]).find((c) => c.type === "text")?.text;
      if (result.isError) return { ok: false, reason: not_found.some((s) => text?.includes(s)) ? "not_found" : "tool_error" };
      if (result.structuredContent) return { ok: true, value: result.structuredContent };
      try {
        return { ok: true, value: JSON.parse(text ?? "") };
      } catch {
        return { ok: false, reason: "invalid_result" };
      }
    } catch (err) {
      const timedOut = err instanceof McpError && err.code === ErrorCode.RequestTimeout;
      return { ok: false, reason: timedOut ? "timeout" : "connection_failed" };
    } finally {
      await client.close().catch(() => {});
    }
  }

  private readTool(config: z.infer<typeof configSchema>, tool: string) {
    const entry = Object.hasOwn(config.read_tools, tool) ? config.read_tools[tool] : undefined;
    if (!entry) throw new HubError(`${tool} is not in read_tools in ${this.configPath}; nothing was checked`);
    return entry;
  }

  private loadConfig(): z.infer<typeof configSchema> {
    if (!existsSync(this.configPath)) {
      throw new HubError(
        `No read-only checker connection is configured: create ${this.configPath} ` +
          `(see "Check evidence" in the README); nothing was checked`,
      );
    }
    try {
      return configSchema.parse(JSON.parse(readFileSync(this.configPath, "utf8")));
    } catch (err) {
      const why = err instanceof z.ZodError ? z.prettifyError(err) : (err as Error).message;
      throw new HubError(`Invalid checker configuration in ${this.configPath}: ${why}`);
    }
  }
}
