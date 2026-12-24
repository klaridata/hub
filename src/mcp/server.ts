import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { EVIDENCE_KINDS, TASK_STATUSES } from "../domain/events.js";
import { HubError, type Hub } from "../domain/hub.js";
import { findDecision, findTask } from "../domain/state.js";

const caseId = z.string().describe("Case ID from list_cases or create_case.");
const write = {
  actor: z
    .string()
    .max(200)
    .optional()
    .describe(
      "Who is making this change, such as an agent or person name. Defaults to the MCP client's name. " +
        "Stored as reported, not verified.",
    ),
  expected_version: z
    .number()
    .int()
    .min(1)
    .optional()
    .describe("Reject the write unless the case is at this version. Use the version from get_case_context."),
};

/** Builds an MCP server exposing the hub. Transport is chosen by the caller. */
export function createMcpServer(hub: Hub, version: string): McpServer {
  const server = new McpServer(
    { name: "klaridata-hub", version },
    {
      instructions:
        "Klaridata keeps persistent operational context as cases: long-lived objectives with tasks, " +
        "decisions, and evidence links. Every change is an append-only, versioned event. Call list_cases, " +
        "then get_case_context before acting on a case. Information here is reported by clients and not " +
        "independently verified, except evidence checks the hub performed itself with check_evidence.",
    },
  );

  // Without an explicit actor, attribute the write to the client's self-reported name.
  const who = (actor: string | undefined) => actor ?? server.server.getClientVersion()?.name;

  // Handler arguments are typed by `S`. The SDK cannot infer its callback type
  // from a generic shape, hence the cast at registration. Writes only append
  // events, so no tool is destructive; gateways use these hints to gate calls.
  const tool = <S extends z.ZodRawShape>(
    name: string,
    description: string,
    inputSchema: S,
    handler: (args: z.infer<z.ZodObject<S>>) => unknown,
    readOnly = false,
    openWorld = false,
  ) =>
    server.registerTool(
      name,
      {
        description,
        inputSchema,
        annotations: { readOnlyHint: readOnly, destructiveHint: false, idempotentHint: readOnly, openWorldHint: openWorld },
      },
      ((args: z.infer<z.ZodObject<S>>) => run(() => handler(args))) as never,
    );

  tool(
    "list_cases",
    "List all cases with their objective, version, and task counts by status.",
    {},
    () => ({ cases: hub.listCases() }),
    true,
  );

  tool(
    "create_case",
    "Create a case: a persistent, long-lived business objective that tasks, decisions, and evidence belong to.",
    {
      title: z.string().describe("Short name of the case."),
      objective: z.string().describe("The business objective the case pursues."),
      description: z.string().optional().describe("Background and scope."),
      actor: write.actor,
    },
    ({ actor, ...input }) => ({ case: hub.createCase(input, { actor: who(actor) }) }),
  );

  tool(
    "get_case_context",
    "Get the full state of a case: objective, tasks, decisions, and evidence. Pass as_of_version or as_of_time " +
      "to reconstruct the case as it was at that point.",
    {
      case_id: caseId,
      as_of_version: z.number().int().min(1).optional().describe("Reconstruct state after this event version."),
      as_of_time: z.string().optional().describe("Reconstruct state from events recorded at or before this ISO-8601 time."),
    },
    ({ case_id, as_of_version, as_of_time }) => ({
      case: hub.getCase(case_id, { version: as_of_version, time: as_of_time }),
    }),
    true,
  );

  tool(
    "get_history",
    "List the events of a case in order, optionally within a version range.",
    {
      case_id: caseId,
      from_version: z.number().int().min(1).optional(),
      to_version: z.number().int().min(1).optional(),
    },
    ({ case_id, from_version, to_version }) => ({
      events: hub.getHistory(case_id, { from: from_version, to: to_version }),
    }),
    true,
  );

  tool(
    "add_task",
    "Add a task to a case. New tasks start as todo. Returns the task and the new case version.",
    {
      case_id: caseId,
      title: z.string(),
      description: z.string().optional(),
      ...write,
    },
    ({ case_id, actor, expected_version, ...input }) => {
      const { case: s, task_id } = hub.addTask(case_id, input, { actor: who(actor), expected_version });
      return { case_id, version: s.version, task: findTask(s, task_id) };
    },
  );

  tool(
    "set_task_status",
    `Change a task's status. Statuses: ${TASK_STATUSES.join(", ")}. To record progress without changing the status, ` +
      "pass the current status with a note. Returns the task and the new case version.",
    {
      case_id: caseId,
      task_id: z.string().describe("Task ID, such as T1."),
      status: z.enum(TASK_STATUSES),
      note: z.string().optional().describe("Why the status changed, or progress on an unchanged status. Replaces the note shown on the task."),
      ...write,
    },
    ({ case_id, actor, expected_version, ...input }) => {
      const s = hub.setTaskStatus(case_id, input, { actor: who(actor), expected_version });
      return { case_id, version: s.version, task: findTask(s, input.task_id) };
    },
  );

  tool(
    "record_decision",
    "Record a decision with its rationale. To change a decision, record a new one that supersedes it; " +
      "decisions are never edited. Returns the decision, any decision it superseded, and the new case version.",
    {
      case_id: caseId,
      title: z.string(),
      rationale: z.string(),
      alternatives: z.array(z.string()).optional().describe("Options considered and not chosen."),
      supersedes: z.string().optional().describe("ID of an active decision this one replaces, such as D1."),
      ...write,
    },
    ({ case_id, actor, expected_version, ...input }) => {
      const { case: s, decision_id } = hub.recordDecision(case_id, input, { actor: who(actor), expected_version });
      return {
        case_id,
        version: s.version,
        decision: findDecision(s, decision_id),
        ...(input.supersedes !== undefined && { superseded: findDecision(s, input.supersedes) }),
      };
    },
  );

  tool(
    "link_evidence",
    "Link a reference to supporting material, such as a commit, document, or URL, to a case, task, or decision. " +
      "The hub stores the reference only, not the content, and marks it as reported: it does not check it. " +
      "Returns the evidence and the new case version.",
    {
      case_id: caseId,
      kind: z.enum(EVIDENCE_KINDS),
      uri: z.string().describe("Where the evidence lives: a URL, commit SHA, or repository path."),
      title: z.string(),
      summary: z.string().optional().describe("What the evidence shows. Avoid copying sensitive content."),
      target_type: z.enum(["case", "task", "decision"]),
      target_id: z.string().optional().describe("Task or decision ID. Omit when target_type is case."),
      invocation: z
        .object({
          tool: z.string().describe("The tool that was called, such as bank__create_payment."),
          object_ref: z.string().describe(
            "The object it acted on, such as a payment ID. Join the parts with / when it takes several to identify it, " +
              "such as owner/repo/tag for a GitHub release.",
          ),
          args_hash: z
            .string()
            .optional()
            .describe("SHA-256 hex of the arguments, as the gateway's audit log records it. Never the arguments."),
        })
        .optional()
        .describe("The call this evidence claims. Stored as reported."),
      ...write,
    },
    ({ case_id, actor, expected_version, ...input }) => {
      const { case: s, evidence_id } = hub.linkEvidence(case_id, input, { actor: who(actor), expected_version });
      return { case_id, version: s.version, evidence: s.evidence.find((e) => e.evidence_id === evidence_id) };
    },
  );

  tool(
    "check_evidence",
    "Read an object back from its system of record through the read-only connection configured on this " +
      "machine, and record the check on an evidence item. The result is confirmed when every field in expect " +
      "has exactly that value, contradicted when any differs or is missing or the object does not exist, and " +
      "unreachable when the read gave no answer. Contradicted means not true at the time of the check: a result that is " +
      "still pending shows this way too, so read the observed value before treating it as a failure or repeating the action. " +
      "When the evidence has an invocation, the read must be of its object_ref. " +
      "Only the fields named in expect are stored. Returns the evidence with its latest check, and its task.",
    {
      case_id: caseId,
      evidence_id: z.string().describe("Evidence ID, such as E1."),
      tool: z.string().describe("A read tool listed in the checker configuration, such as bank__get_payment."),
      arguments: z
        .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
        .default({})
        .describe(
          "Object-reference arguments for the read, such as {\"payment_id\": \"PMT-0001\"}. The arguments that " +
            "identify the object, joined with /, must equal the evidence's invocation.object_ref when it has one. Stored with the check.",
        ),
      expect: z
        .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
        .describe("Field paths into the read's result and the values they must have, such as {\"payment.status\": \"executed\"}."),
      ...write,
    },
    async ({ case_id, evidence_id, tool: readTool, arguments: args, expect, actor, expected_version }) => {
      const { case: s, evidence } = await hub.checkEvidence(
        case_id,
        { evidence_id, read: { tool: readTool, arguments: args }, predicate: expect },
        { actor: who(actor), expected_version },
      );
      return { case_id, version: s.version, evidence, task: evidence.target.type === "task" ? findTask(s, evidence.target.id!) : undefined };
    },
    false,
    true,
  );

  return server;
}

/** Runs a handler and turns its result or client error into a tool result. */
async function run(fn: () => unknown): Promise<CallToolResult> {
  try {
    const result = (await fn()) as Record<string, unknown>;
    return { content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result };
  } catch (err) {
    if (err instanceof HubError || err instanceof z.ZodError) {
      const message = err instanceof z.ZodError ? z.prettifyError(err) : err.message;
      return { isError: true, content: [{ type: "text", text: `${err.name}: ${message}` }] };
    }
    throw err;
  }
}
