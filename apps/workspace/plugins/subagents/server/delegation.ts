import { bindProfile, delegationTarget } from "../../agents/server/profile.js";
import { answer, assignment, resultSchema, repair, reviewOf, type Requirement } from "./results.js";
import { subagentName, allowedTools } from "./messages.js";
import { defineTool, type ToolExecutionApi, type ToolPark } from "@tome/agent";
import type { Agent, SubagentRunSummary } from "@tome/shared";
import { Type } from "typebox";
import type { TomeDb } from "../../../src/storage/database.js";
import { restrictTools, type ResolvedToolContext } from "../../../src/agent-context.js";
import type { A2aManager } from "../../a2a/server/agent-bridge.js";

function withBranch(text: string, run: SubagentRunSummary) {
	return run.branch ? `${text}\nSeparate worktree on ${run.branch}. Review its changes before integrating.` : text;
}
export type LaunchSubagentInput = {
	api: ToolExecutionApi;
	parentChannelId: string;
	parentAgent: Agent;
	targetAgent: Agent;
	kind: "subagent" | "delegation";
	role: string;
	task: string;
	readOnly: boolean;
	depth: number;
	wait: boolean;
	modelId?: string | null;
	name?: string;
	allowedTools?: string[];
	documentId?: string;
	review?: Requirement;
	context?: "fresh" | "recent" | "fork";
	machine?: string;
	workspace?: "auto" | "shared" | "isolated";
};

type DelegationResult = SubagentRunSummary | Extract<ToolPark, { kind: "wait" }>;

export function delegationTools({
	db,
	peers,
	resolveContext,
	launch,
	wait,
}: {
	db: Pick<TomeDb, "listAgents" | "getSubagent">;
	peers?: Pick<A2aManager, "listPeers" | "callPeer">;
	resolveContext(api: ToolExecutionApi): Promise<ResolvedToolContext>;
	launch(input: LaunchSubagentInput): Promise<DelegationResult>;
	wait(run: SubagentRunSummary, api: ToolExecutionApi): Promise<DelegationResult>;
}) {
	const listAgentsTool = defineTool({
		name: "list_agents",
		description: "List tome, project workspaces and connected A2A agents for delegation.",
		parameters: Type.Object({}),
		execute: async () => {
			const [agents, remoteAgents] = await Promise.all([db.listAgents(false), peers?.listPeers() ?? []]);
			const localLines = agents.map(
				(b) =>
					`- [${b.id}] ${b.name}${b.title ? ` (${b.title})` : ""}${b.paused ? " [PAUSED]" : ""}: ${b.roleDescription || "General assistant"}`,
			);
			const peerLines = remoteAgents
				.filter((p) => p.enabled)
				.map((p) => `- [${p.id}] ${p.name} (${p.status}): ${p.description || p.url}`);
			const sections = [
				"Profiles and projects:",
				...(localLines.length > 0 ? localLines : ["(none)"]),
				"",
				"Connected A2A Remote Agents:",
				...(peerLines.length > 0 ? peerLines : ["(none connected)"]),
			];
			return {
				output: [{ type: "text", text: sections.join("\n") }],
				details: { agentCount: agents.length, peerCount: peerLines.length },
			};
		},
	});

	const spawnSubagentTool = defineTool({
		name: "spawn_subagent",
		replay: "safe",
		description:
			"Start a helper in a separate thread. State its task and expected result. Use the least parent context needed.",
		parameters: Type.Object({
			name: Type.Optional(subagentName),
			workspace: Type.Optional(
				Type.Enum(["auto", "shared", "isolated"], {
					description:
						"Auto gives background writers a separate worktree from committed HEAD in local Git projects. Use shared for uncommitted parent files. Isolated requires a worktree. Changes stay on the child branch until integrated.",
				}),
			),
			tools: Type.Optional(allowedTools),
			documentId: Type.Optional(
				Type.String({
					minLength: 1,
					maxLength: 64,
					description:
						"Assign one live Notes item by ID from read_document or read_board. Requires helpers-read or helpers-edit access. Local helpers only.",
				}),
			),
			context: Type.Optional(
				Type.Enum(["fresh", "recent", "fork"], {
					description:
						"fresh (default) sends the assignment alone. recent adds up to 12 visible user and assistant texts since compaction, including the current request (12,000 characters). fork uses the parent conversation just before this run, including any compaction and earlier tool results. Both can share private information with the helper model.",
				}),
			),
			machine: Type.Optional(
				Type.String({ minLength: 1, maxLength: 128, description: "A configured execution machine alias." }),
			),
			resultSchema,
			repair,
			resultFields: Type.Optional(
				Type.Record(
					Type.String({ pattern: "^[A-Za-z][A-Za-z0-9_]{0,63}$" }),
					Type.Enum(["string", "number", "boolean"]),
					{ maxProperties: 32 },
				),
			),
			role: Type.String({
				description: "Short role title for the subagent, e.g. 'Code Researcher' or 'Test Runner'",
			}),
			task: Type.String({ description: "Clear self-contained task description and expected deliverable" }),
			readOnly: Type.Optional(
				Type.Boolean({
					description: "If true, restricts the subagent to read-only inspection tools (default false)",
				}),
			),
			wait: Type.Optional(
				Type.Boolean({ description: "Wait for the subagent to finish and return its answer (default true)" }),
			),
			modelId: Type.Optional(Type.String({ description: "Optional model ID override for this subagent" })),
		}),
		execute: async (args, api) => {
			const { ctx, agent } = await resolveContext(api);
			if (!agent) throw new Error("Parent agent not found.");
			if (!agent.allowSubagents) {
				throw new Error(`Subagent spawning is disabled for ${agent.name}.`);
			}

			const review = reviewOf(args);
			const run = await launch({
				api,
				...(args.name !== undefined && { name: args.name }),
				...(args.context !== undefined && { context: args.context }),
				...(args.machine !== undefined && { machine: args.machine }),
				...(args.workspace !== undefined && { workspace: args.workspace }),
				...(args.tools !== undefined && { allowedTools: args.tools }),
				...(args.documentId && { documentId: args.documentId }),
				parentChannelId: ctx.channelId,
				parentAgent: agent,
				targetAgent: agent,
				kind: "subagent",
				role: args.role.trim() || "Subagent",
				task: assignment(args.task, args),
				...(review !== undefined && { review }),
				readOnly: Boolean(args.readOnly),
				depth: (ctx.depth ?? 0) + 1,
				wait: args.wait !== false,
				modelId: args.modelId?.trim() || null,
			});
			if (run.kind === "wait") return run;
			if ((args.resultFields || args.resultSchema !== undefined) && run.status === "completed") {
				const result = answer(run.summary ?? "", args);
				return {
					output: [{ type: "text", text: JSON.stringify(result) }],
					details: { subagentId: run.id, childChannelId: run.childChannelId, status: run.status, result },
				};
			}
			const text =
				run.status === "completed"
					? `[Subagent "${run.role}" (${run.id}) completed]\n${run.summary ?? "(no text output)"}`
					: run.status === "cancelled"
						? `[Subagent "${run.role}" (${run.id}) cancelled]`
						: run.status === "failed"
							? `[Subagent "${run.role}" (${run.id}) failed]: ${run.error ?? "Unknown error"}`
							: `[Subagent "${run.role}" (${run.id}) started in background (channel ${run.childChannelId}). Call check_subagent to retrieve its result.]`;
			return {
				output: [{ type: "text", text: withBranch(text, run) }],
				isError: run.status === "failed" || run.status === "cancelled",
				details: { subagentId: run.id, childChannelId: run.childChannelId, status: run.status },
			};
		},
	});

	const delegateToAgentTool = defineTool({
		name: "delegate_to_agent",
		replay: "safe",
		description: "Run a task in another local workspace using its folder, instructions, skills and model.",
		parameters: Type.Object({
			resultSchema,
			repair,
			agent: Type.String({ description: "Workspace ID or unique name from list_agents" }),
			task: Type.String({ description: "Task instructions for this workspace" }),
			wait: Type.Optional(
				Type.Boolean({
					description: "Wait for the delegated task and return its reply (default true)",
				}),
			),
		}),
		execute: async (args, api) => {
			const { ctx, agent: parentAgent } = await resolveContext(api);
			if (!parentAgent) throw new Error("Parent agent not found.");
			if (!parentAgent.allowDelegation) {
				throw new Error(`Project delegation is disabled for ${parentAgent.name}.`);
			}

			const allAgents = await db.listAgents(false);
			let target = delegationTarget(allAgents, args.agent, "approved");
			if (!target) {
				throw new Error(`Agent "${args.agent}" not found. Call list_agents to see available workspaces.`);
			}
			if (target.kind === "project") {
				const profileId = parentAgent.profileId ?? parentAgent.id;
				target = bindProfile(
					target,
					allAgents.find((a) => a.id === profileId),
				);
			}
			if (target.paused) {
				throw new Error(`${target.name} is paused and cannot accept delegated work.`);
			}
			const review = reviewOf(args);
			const run = await launch({
				api,
				parentChannelId: ctx.channelId,
				parentAgent,
				targetAgent: target,
				kind: "delegation",
				role: target.title || target.name,
				task: assignment(args.task, args),
				...(review !== undefined && { review }),
				readOnly: false,
				depth: (ctx.depth ?? 0) + 1,
				wait: args.wait !== false,
				modelId: null,
			});
			if (run.kind === "wait") return run;
			if (args.resultSchema !== undefined && run.status === "completed") {
				const result = answer(run.summary ?? "", args);
				return {
					output: [{ type: "text", text: JSON.stringify(result) }],
					details: {
						subagentId: run.id,
						childChannelId: run.childChannelId,
						targetAgentId: target.id,
						status: run.status,
						result,
					},
				};
			}
			const text =
				run.status === "completed"
					? `[${target.name} (${run.id}) completed]\n${run.summary ?? "(no text output)"}`
					: run.status === "cancelled"
						? `[${target.name} (${run.id}) cancelled]`
						: run.status === "failed"
							? `[${target.name} (${run.id}) failed]: ${run.error ?? "Unknown error"}`
							: `[Delegated to ${target.name} (${run.id}) in background (channel ${run.childChannelId}). Call check_subagent to check progress.]`;
			return {
				output: [{ type: "text", text: withBranch(text, run) }],
				isError: run.status === "failed" || run.status === "cancelled",
				details: {
					subagentId: run.id,
					childChannelId: run.childChannelId,
					targetAgentId: target.id,
					status: run.status,
				},
			};
		},
	});

	const checkSubagentTool = defineTool({
		name: "check_subagent",
		replay: "safe",
		description: "Check status or wait for completion of a background subagent or delegated agent task.",
		parameters: Type.Object({
			subagentId: Type.String({ description: "Subagent run ID returned by spawn_subagent or delegate_to_agent" }),
			wait: Type.Optional(Type.Boolean({ description: "If true, wait until the subagent finishes (default true)" })),
		}),
		execute: async (args, api) => {
			const { ctx } = await resolveContext(api);
			const initial = await db.getSubagent(args.subagentId);
			if (!initial || (ctx.channelId && initial.parentChannelId !== ctx.channelId)) {
				throw new Error(`Subagent "${args.subagentId}" not found.`);
			}
			const record = args.wait === false ? initial : await wait(initial, api);
			if (record.kind === "wait") return record;
			const text =
				record.status === "completed"
					? `[${record.role} (${record.id}) — completed]\n${record.summary ?? "(no output)"}`
					: record.status === "failed"
						? `[${record.role} (${record.id}) — failed]: ${record.error ?? "Unknown error"}`
						: `[${record.role} (${record.id}) — ${record.status}] (channel ${record.childChannelId})`;
			return {
				output: [{ type: "text", text: withBranch(text, record) }],
				isError: record.status === "failed" || record.status === "cancelled",
				details: {
					subagentId: record.id,
					status: record.status,
					childChannelId: record.childChannelId,
				},
			};
		},
	});

	const a2aCallAgentTool = defineTool({
		name: "a2a_call_agent",
		description: "Send a task to an external A2A-compatible remote agent connected in Apps -> A2A Agents.",
		parameters: Type.Object({
			peer: Type.String({ description: "Peer ID from list_agents or a unique name or slug" }),
			task: Type.String({ description: "Task message to send to the remote A2A agent" }),
		}),
		execute: async (args, api) => {
			const { ctx, agent } = await resolveContext(api);
			if (!peers) throw new Error("Connections are disabled.");
			if (!agent || ctx.readOnly || !restrictTools(agent.enabledTools, ctx.allowedTools).includes("a2a_call_agent"))
				throw new Error("This chat no longer has access to A2A agents.");
			const result = await peers.callPeer({ id: args.peer }, args.task, api.signal, ctx.depth ?? 0);
			return {
				output: [{ type: "text", text: `[A2A ${result.peerName} · ${result.state}]\n${result.output}` }],
				details: {
					peer: result.peerName,
					state: result.state,
					...(result.taskId ? { taskId: result.taskId } : {}),
				},
			};
		},
	});
	return { listAgentsTool, spawnSubagentTool, delegateToAgentTool, checkSubagentTool, a2aCallAgentTool };
}
