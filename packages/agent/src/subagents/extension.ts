import { Type } from "@tome/ai";
import { CALL_IDENTITY, needsCallIdentity } from "../tools/tool-input.ts";
import { defineExtension, defineTool, section, type AgentBlueprint } from "../extensions/agent-definitions.ts";
import type { AgentRuntime } from "../runtime/agent-runtime.ts";
import type { AgentChange } from "../agents/agent-options.ts";
import type { ConversationId } from "../conversations/record-ids.ts";
import type { Extension } from "../extensions/agent-extension.ts";
import type { ToolExecutionApi, ToolRegistration } from "../tools/tool-execution.ts";
import {
	cancelChildRequest,
	cancelSubagents,
	DEFAULT_MAX_SUBAGENT_DEPTH,
	isAgentBlueprint,
	listSubagents,
	spawnSubagent,
	type SubagentRecord,
} from "./subagent-lifecycle.ts";
import { DEFAULT_TASK_GRAPH_CONCURRENCY, advanceTaskGraph, type TaskGraphNode } from "./task-graph.ts";

async function delegationKey(api: ToolExecutionApi) {
	const identity = await api.getMemo(CALL_IDENTITY);
	if (identity === undefined) return `${api.runId}:${api.callId}`;
	if (typeof identity !== "string" || !identity) throw new TypeError("Invalid saved delegation identity");
	return identity;
}

function indexChildren(children: readonly SubagentRecord[]) {
	const records = new Map<string, SubagentRecord | null>();
	for (const child of children) records.set(child.id, records.has(child.id) ? null : child);
	return (id: string) => {
		const child = records.get(id);
		if (child === null) throw new Error(`Ambiguous subagent ID "${id}"`);
		return child;
	};
}

/** Provide the runtime and the roles available when a tool delegates work. */
export type SubagentsExtensionOptions<T extends ToolRegistration = ToolRegistration> = {
	readonly runtime: () => AgentRuntime<T>;
	readonly roles?: Readonly<Record<string, AgentBlueprint<T> | AgentChange>>;
	readonly maxDepth?: number;
	readonly maxConcurrency?: number;
	readonly name?: string;
};

/** Register tools for delegating work to child agents and inspecting their progress. */
export function createSubagentsExtension<T extends ToolRegistration = ToolRegistration>(
	options: SubagentsExtensionOptions<T>,
): Extension<ToolRegistration> {
	const roles = options.roles ?? {};
	const maxDepth = options.maxDepth ?? DEFAULT_MAX_SUBAGENT_DEPTH;
	const maxConcurrency = options.maxConcurrency ?? DEFAULT_TASK_GRAPH_CONCURRENCY;

	const resolveRoleAgent = (
		role: string | undefined,
		instructions: string | undefined,
		activeTools: readonly string[] | undefined,
	): AgentBlueprint<T> | AgentChange | undefined => {
		const preset = role && Object.hasOwn(roles, role) ? roles[role] : undefined;
		if (isAgentBlueprint(preset)) {
			if (instructions === undefined && activeTools === undefined) return preset;
			return {
				...preset,
				config: {
					...preset.config,
					...(instructions === undefined ? {} : { instructions }),
					...(activeTools === undefined ? {} : { activeTools }),
				},
			};
		}
		const baseChange: AgentChange = preset ?? {};
		if (instructions === undefined && activeTools === undefined && Object.keys(baseChange).length === 0) {
			return undefined;
		}
		return {
			...baseChange,
			...(instructions === undefined ? {} : { instructions }),
			...(activeTools === undefined ? {} : { activeTools }),
		};
	};

	function report(
		result: Pick<SubagentRecord, "id" | "role" | "status" | "answerText" | "error" | "turns" | "conversationId">,
	) {
		const label = `Subagent ${result.id}${result.role ? ` (${result.role})` : ""} ${result.status}`;
		const text =
			result.status === "completed"
				? `[${label}]\n${result.answerText || "(no text output)"}`
				: `[${label}]: ${result.error ?? "Failed"}`;
		return {
			output: [{ type: "text" as const, text }],
			isError: result.status !== "completed",
			details: {
				id: result.id,
				conversationId: Number(result.conversationId),
				status: result.status,
				turns: result.turns ?? 0,
			},
		};
	}

	const spawnTool = defineTool({
		name: "spawn_subagent",
		description:
			"Spawn a durable child subagent conversation to handle a focused subtask in isolation. Set wait=false to launch in the background and collect results later with wait_subagent.",
		parameters: Type.Object({
			task: Type.String({ description: "Self-contained prompt or task instructions for the subagent." }),
			role: Type.Optional(Type.String({ description: "Optional role name or registered specialist role." })),
			instructions: Type.Optional(Type.String({ description: "Optional custom system instructions override." })),
			activeTools: Type.Optional(
				Type.Array(Type.String(), { description: "Optional allowlist of tool names for the subagent." }),
			),
			wait: Type.Optional(Type.Boolean({ description: "Wait for completion before returning (default true)." })),
			owned: Type.Optional(
				Type.Boolean({
					description: "Keep parent busy until this subagent finishes and cascade abort to it (default true).",
				}),
			),
		}),
		replay: "safe",
		async execute(args, api, context) {
			const runtime = options.runtime();
			const parentConversation = await runtime.openConversation(api.conversationId, context);
			if (api.wake?.kind === "children") {
				const children = parentConversation ? await listSubagents(runtime, parentConversation, context) : [];
				const child = typeof api.checkpoint === "string" ? indexChildren(children)(api.checkpoint) : undefined;
				if (!child || child.status === "running") throw new Error("Missing settled subagent");
				return report(child);
			}
			const agent = resolveRoleAgent(args.role, args.instructions, args.activeTools);
			const handle = await spawnSubagent(runtime, {
				...(args.role === undefined ? {} : { role: args.role }),
				...(agent === undefined ? {} : { agent }),
				input: args.task,
				maxDepth,
				owned: args.owned ?? true,
				parentRunId: api.runId,
				idempotencyKey: await delegationKey(api),
				...(parentConversation === undefined ? {} : { parentConversation }),
				context,
			});
			if (args.wait === false) {
				return {
					output: [
						{
							type: "text",
							text: `Started subagent ${handle.id} (conversation ${Number(handle.conversationId)}). Use wait_subagent to collect its result.`,
						},
					],
					details: {
						id: handle.id,
						conversationId: Number(handle.conversationId),
						status: "running",
						turns: null,
					},
				};
			}

			if (handle.runId) return { kind: "wait", runIds: [handle.runId], checkpoint: handle.id };
			return report(await handle.wait(context));
		},
	});

	const waitTool = defineTool({
		name: "wait_subagent",
		description: "Wait for one or more background subagents to complete and return their answers.",
		parameters: Type.Object({
			ids: Type.Array(Type.String({ minLength: 1 }), {
				minItems: 1,
				uniqueItems: true,
				description: "Subagent IDs returned by spawn_subagent.",
			}),
			policy: Type.Optional(
				Type.Union([Type.Literal("all"), Type.Literal("any"), Type.Literal("failFast")], {
					description:
						'Wait for "all" subagents (default), first to finish ("any"), or cancel siblings on first failure ("failFast").',
				}),
			),
		}),
		replay: "safe",
		async execute(args, api, context) {
			const runtime = options.runtime();
			const parentConversation = await runtime.openConversation(api.conversationId, context);
			const existing = parentConversation ? await listSubagents(runtime, parentConversation, context) : [];
			const byId = indexChildren(existing);
			const records = args.ids.map((id) => {
				const record = byId(id);
				if (!record) throw new Error(`Unknown subagent "${id}"`);
				return record;
			});
			const finished = records.filter((record) => record.status !== "running");
			const pending = records.filter((record) => record.status === "running");
			if (pending.length && (args.policy !== "any" || !finished.length)) {
				const runIds = pending.map((record) => {
					if (!record.runId) throw new Error(`Subagent "${record.id}" has no active run`);
					return record.runId;
				});
				const failed = args.policy === "failFast" && finished.some((record) => record.status !== "completed");
				if (failed) {
					for (const record of pending) {
						const child = await runtime.openConversation(record.conversationId, context);
						if (child)
							await cancelChildRequest(runtime, child, record, "Sibling subagent failed (failFast)", context);
					}
				}
				return {
					kind: "wait",
					runIds,
					policy: !failed && (args.policy === "any" || args.policy === "failFast") ? "any" : "allSettled",
				};
			}
			const winner = api.wake?.kind === "children" ? api.wake.outcomes[0]?.runId : undefined;
			let results = finished;
			if (args.policy === "any") {
				const chosen = finished.find((record) => record.runId === winner) ?? finished[0];
				if (!chosen) throw new Error("Expected a finished subagent.");
				results = [chosen];
			}
			const lines = results.map((r) =>
				r.status === "completed"
					? `[${r.id} completed]\n${r.answerText || "(no text output)"}`
					: `[${r.id} ${r.status}]: ${r.error ?? "Failed"}`,
			);
			return {
				output: [{ type: "text", text: lines.join("\n\n") }],
				isError: results.some((r) => r.status !== "completed"),
				details: {
					results: results.map((r) => ({
						id: r.id,
						status: r.status,
						answerText: r.answerText ?? "",
						error: r.error ?? null,
					})),
				},
			};
		},
	});

	const listTool = defineTool({
		name: "list_subagents",
		description: "List all child subagents spawned by the current conversation and their durable status.",
		parameters: Type.Object({}),
		replay: "safe",
		async execute(_args, api, context) {
			const runtime = options.runtime();
			const parentConversation = await runtime.openConversation(api.conversationId, context);
			const items = parentConversation ? await listSubagents(runtime, parentConversation, context) : [];
			const text =
				items.length === 0
					? "No subagents spawned in this conversation."
					: items
							.map(
								(item) =>
									`- ${item.id} (${item.role ?? "subagent"}, status=${item.status}, conversation=${Number(item.conversationId)})`,
							)
							.join("\n");
			return {
				output: [{ type: "text", text }],
				details: {
					subagents: items.map((item) => ({
						id: item.id,
						role: item.role ?? null,
						status: item.status,
						conversationId: Number(item.conversationId),
					})),
				},
			};
		},
	});

	const cancelTool = defineTool({
		name: "cancel_subagent",
		description: "Cancel a running child subagent. Omit the ID to cancel all running children owned by this parent.",
		parameters: Type.Object({
			id: Type.Optional(
				Type.String({
					minLength: 1,
					description: "Subagent ID to cancel. Omit to cancel all running owned children.",
				}),
			),
			reason: Type.Optional(Type.String({ description: "Optional cancellation reason." })),
		}),
		replay: "unsafe",
		async execute(args, api, context) {
			const runtime = options.runtime();
			const reason = args.reason ?? "Cancelled by parent agent";
			if (args.id !== undefined) {
				const parentConversation = await runtime.openConversation(api.conversationId, context);
				const items = parentConversation ? await listSubagents(runtime, parentConversation, context) : [];
				const found = indexChildren(items)(args.id);
				if (found && found.status !== "running")
					return { output: [{ type: "text", text: `Subagent ${args.id} already settled.` }] };
				const child = found && (await runtime.openConversation(found.conversationId, context));
				if (!child) return { output: [{ type: "text", text: `Subagent "${args.id}" not found.` }], isError: true };
				if (!(await cancelChildRequest(runtime, child, found, reason, context)))
					return { output: [{ type: "text", text: `Subagent ${args.id} is no longer running.` }] };
				return { output: [{ type: "text", text: `Cancelled subagent ${args.id}.` }] };
			}
			const parentConversation = await runtime.openConversation(api.conversationId, context);
			const count = parentConversation ? await cancelSubagents(runtime, parentConversation, reason, context) : 0;
			return { output: [{ type: "text", text: `Cancelled ${count} running subagent(s).` }] };
		},
	});

	const taskGraphTool = defineTool({
		name: "run_task_graph",
		description:
			"Run a DAG of dependent subagent tasks in parallel, automatically passing completed dependency outputs to downstream tasks.",
		parameters: Type.Object({
			tasks: Type.Array(
				Type.Object({
					id: Type.String({ description: "Unique task node identifier." }),
					title: Type.Optional(Type.String({ description: "Short human-readable task label." })),
					role: Type.Optional(Type.String({ description: "Optional role name or registered specialist role." })),
					task: Type.String({ description: "Task prompt for this node." }),
					dependsOn: Type.Optional(
						Type.Array(Type.String(), { description: "IDs of upstream tasks that must complete first." }),
					),
					instructions: Type.Optional(Type.String({ description: "Optional custom instructions override." })),
					activeTools: Type.Optional(Type.Array(Type.String())),
				}),
				{ minItems: 1 },
			),
			maxConcurrency: Type.Optional(Type.Number({ description: "Maximum concurrent tasks." })),
			failurePolicy: Type.Optional(
				Type.Union([Type.Literal("skipDependents"), Type.Literal("failFast"), Type.Literal("continue")]),
			),
		}),
		replay: "unsafe",
		async execute(args, api, context) {
			const runtime = options.runtime();
			const parentConversation = await runtime.openConversation(api.conversationId, context);
			const nodes: TaskGraphNode<T>[] = args.tasks.map((task) => {
				const agent = resolveRoleAgent(task.role, task.instructions, task.activeTools);
				return {
					id: task.id,
					...(task.title === undefined ? {} : { title: task.title }),
					...(task.role === undefined ? {} : { role: task.role }),
					...(task.dependsOn === undefined ? {} : { dependsOn: task.dependsOn }),
					...(agent === undefined ? {} : { agent }),
					input: task.task,
				};
			});
			const parked = new Map<string, ConversationId>();
			const key = await delegationKey(api);
			const snapshot = await advanceTaskGraph(
				runtime,
				nodes,
				{
					id: `graph:${key}`,
					maxConcurrency: args.maxConcurrency ?? maxConcurrency,
					maxDepth,
					failurePolicy: args.failurePolicy ?? "skipDependents",
					parentRunId: api.runId,
					idempotencyKeyPrefix: key,
					...(parentConversation === undefined ? {} : { parentConversation }),
					context,
				},
				parked,
			);
			if (parked.size) return { kind: "wait", policy: "any", runIds: [...parked.keys()] };

			const ordered = snapshot.order.map((nodeId) => {
				const result = snapshot.nodes[nodeId];
				if (!result) throw new Error(`Missing result for ${nodeId}`);
				return result;
			});
			const lines = ordered.map((r) => {
				return r.status === "completed"
					? `### ${r.id} [completed]\n${r.answerText || "(no text output)"}`
					: `### ${r.id} [${r.status}]\n${r.error ?? "Did not complete"}`;
			});
			return {
				output: [
					{ type: "text", text: `Task graph ${snapshot.id} (${snapshot.status}):\n\n${lines.join("\n\n")}` },
				],
				isError: snapshot.status !== "completed",
				details: {
					id: snapshot.id,
					status: snapshot.status,
					order: [...snapshot.order],
					nodes: Object.fromEntries(
						ordered.map((r) => {
							return [
								r.id,
								{ status: r.status, conversationId: r.conversationId ? Number(r.conversationId) : null },
							];
						}),
					),
				},
			};
		},
	});

	const roleEntries = Object.entries(roles);
	const sections =
		roleEntries.length > 0
			? [
					section("subagents", () => {
						const entries = roleEntries.map(([name, spec]) => {
							const instructions = isAgentBlueprint(spec) ? spec.config.instructions : spec.instructions;
							const desc = typeof instructions === "string" ? instructions.split(/\r?\n/)[0]?.slice(0, 120) : "";
							return desc ? `- ${name}: ${desc}` : `- ${name}`;
						});
						return `Available specialist subagent roles:\n${entries.join("\n")}`;
					}),
				]
			: [];

	return defineExtension({
		name: options.name ?? "subagents",
		tools: [
			Object.assign(spawnTool, { [needsCallIdentity]: true }),
			waitTool,
			listTool,
			cancelTool,
			Object.assign(taskGraphTool, { [needsCallIdentity]: true }),
		],
		...(sections.length > 0 ? { sections } : {}),
	});
}
