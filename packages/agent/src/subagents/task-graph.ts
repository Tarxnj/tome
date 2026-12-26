import { errorMessage } from "../errors.ts";
import { notifyObserver } from "@tome/spine/observer";
import type { AssistantMessage } from "@tome/ai";
import { BACKGROUND_CONTEXT, type Context, withoutAbortSignal } from "@tome/spine/context";
import { randomUUID, raceWithAbort } from "@tome/spine/platform";
import { defineState } from "../conversations/state.ts";
import type { AgentBlueprint } from "../extensions/agent-definitions.ts";
import type { AgentRuntime, Conversation } from "../runtime/agent-runtime.ts";
import type { AgentChange } from "../agents/agent-options.ts";
import type { ConversationId } from "../conversations/record-ids.ts";
import type { JsonObject } from "@tome/spine/json";
import type { ToolRegistration } from "../tools/tool-execution.ts";
import type { UserInput } from "../conversations/conversation-records.ts";
import { isAgentBlueprint, listSubagents, spawnSubagent, type SubagentHandle } from "./subagent-lifecycle.ts";

/** Conversation state namespace for graph progress. */
export const TASK_GRAPH_STATE_NS = "agent.taskGraphs";
/** Default limit on simultaneous nodes in a task graph. */
export const DEFAULT_TASK_GRAPH_CONCURRENCY = 4;

/** Distinguishes waiting, active, finished, skipped and cancelled graph work. */
export type TaskGraphNodeStatus = "pending" | "running" | "completed" | "failed" | "skipped" | "cancelled";
/** Decide whether to stop other nodes, skip dependents or continue after failure. */
export type TaskGraphFailurePolicy = "failFast" | "skipDependents" | "continue";

/** Progress or final result for a single node in a graph. */
export type TaskGraphNodeResult = {
	readonly id: string;
	readonly title?: string;
	readonly role?: string;
	readonly dependsOn: readonly string[];
	readonly status: TaskGraphNodeStatus;
	readonly conversationId?: ConversationId;
	readonly answerText?: string;
	readonly answer?: AssistantMessage;
	readonly error?: string;
	readonly startedAt?: number;
	readonly finishedAt?: number;
};

/** One unit of delegated work and its dependencies. */
export type TaskGraphNode<T extends ToolRegistration = ToolRegistration> = {
	readonly id: string;
	readonly title?: string;
	readonly role?: string;
	readonly dependsOn?: readonly string[];
	readonly agent?: AgentBlueprint<T> | AgentChange;
	readonly input: UserInput | ((deps: Readonly<Record<string, TaskGraphNodeResult>>) => UserInput);
	readonly metadata?: JsonObject;
};

/** A point-in-time view of graph execution and individual node results. */
export type TaskGraphSnapshot = {
	readonly id: string;
	readonly status: "running" | "completed" | "failed" | "cancelled";
	readonly createdAt: number;
	readonly finishedAt?: number;
	readonly order: readonly string[];
	readonly nodes: Readonly<Record<string, TaskGraphNodeResult>>;
};

/** Control scheduling, concurrency and failure handling for a group of related tasks. */
export type TaskGraphOptions = {
	readonly id?: string;
	readonly maxConcurrency?: number;
	readonly maxDepth?: number;
	readonly failurePolicy?: TaskGraphFailurePolicy;
	readonly injectDependencyContext?: boolean;
	readonly parentConversation?: Conversation;
	readonly parentRunId?: string;
	readonly idempotencyKeyPrefix?: string;
	readonly onUpdate?: (snapshot: TaskGraphSnapshot) => void;
	readonly context?: Context;
};

/** Stored graph information used to resume work in the parent conversation. */
export type TaskGraphState = {
	readonly graphs: Readonly<Record<string, TaskGraphSnapshot>>;
};

/** Typed state definition for storing graph progress on a conversation. */
export const TaskGraphContextState = defineState<TaskGraphState>({
	namespace: TASK_GRAPH_STATE_NS,
	forkPolicy: "initial",
	initial: () => ({ graphs: {} }),
});

function formatDependencyContext(
	dependsOn: readonly string[],
	results: Readonly<Record<string, TaskGraphNodeResult>>,
): string {
	const sections: string[] = [];
	for (const depId of dependsOn) {
		const dep = results[depId];
		if (!dep) continue;
		const header = dep.title ? `${dep.id} (${dep.title})` : dep.id;
		const body =
			dep.status === "completed"
				? dep.answerText || "(no text output)"
				: `[${dep.status}] ${dep.error ?? "No output"}`;
		sections.push(`### ${header}\n${body}`);
	}
	if (sections.length === 0) return "";
	return `<dependency_results>\n${sections.join("\n\n")}\n</dependency_results>\n\n`;
}

function prependContextToUserInput(prefix: string, input: UserInput): UserInput {
	if (!prefix) return input;
	if (typeof input === "string") return `${prefix}${input}`;
	return [{ type: "text", text: prefix }, ...input];
}

/** Check node identities and dependencies before starting any work. */
export function validateTaskGraph<T extends ToolRegistration = ToolRegistration>(
	nodes: readonly TaskGraphNode<T>[],
): readonly string[] {
	if (nodes.length === 0) {
		throw new Error("Task graph must contain at least one node");
	}
	const byId = new Map<string, TaskGraphNode<T>>();
	for (const node of nodes) {
		const id = node.id.trim();
		if (!id) throw new Error("Task graph node id must be a non-empty string");
		if (id !== node.id)
			throw new Error(`Task graph node id "${node.id}" must not have leading or trailing whitespace`);
		if (byId.has(id)) throw new Error(`Duplicate task graph node id "${id}"`);
		byId.set(id, node);
	}
	for (const node of nodes) {
		for (const dep of node.dependsOn ?? []) {
			if (dep === node.id) throw new Error(`Task graph node "${node.id}" cannot depend on itself`);
			if (!byId.has(dep)) throw new Error(`Task graph node "${node.id}" depends on unknown node "${dep}"`);
		}
	}

	const visiting = new Set<string>();
	const visited = new Set<string>();
	const order: string[] = [];
	const stack: { id: string; next: number }[] = [];
	for (const node of nodes) {
		if (visited.has(node.id)) continue;
		stack.push({ id: node.id, next: 0 });
		visiting.add(node.id);
		while (true) {
			const frame = stack.at(-1);
			if (!frame) break;
			const current = byId.get(frame.id);
			if (!current) throw new Error(`Unknown task graph node ${frame.id}`);
			const dep = current.dependsOn?.[frame.next++];
			if (dep === undefined) {
				stack.pop();
				visiting.delete(frame.id);
				visited.add(frame.id);
				order.push(frame.id);
			} else if (visiting.has(dep)) {
				const path = stack.map((item) => item.id);
				const cycle = [...path.slice(path.indexOf(dep)), dep].join(" -> ");
				throw new Error(`Task graph contains a dependency cycle: ${cycle}`);
			} else if (!visited.has(dep)) {
				stack.push({ id: dep, next: 0 });
				visiting.add(dep);
			}
		}
	}
	return order;
}

/** Execute dependent tasks with a concurrency limit and return a snapshot of the results. */
export async function runTaskGraph<T extends ToolRegistration = ToolRegistration>(
	runtime: AgentRuntime<T>,
	nodes: readonly TaskGraphNode<T>[],
	options: TaskGraphOptions = {},
): Promise<TaskGraphSnapshot> {
	return advanceTaskGraph(runtime, nodes, options);
}

function snapshotNode<T extends ToolRegistration>({ input, agent, ...fields }: TaskGraphNode<T>): TaskGraphNode<T> {
	return {
		...structuredClone(fields),
		input: typeof input === "function" ? input : structuredClone(input),
		...(agent === undefined
			? {}
			: {
					agent: isAgentBlueprint(agent)
						? { name: agent.name, config: structuredClone(agent.config), extensions: [...agent.extensions] }
						: structuredClone(agent),
				}),
	};
}

export async function advanceTaskGraph<T extends ToolRegistration>(
	runtime: AgentRuntime<T>,
	request: readonly TaskGraphNode<T>[],
	options: TaskGraphOptions,
	parked?: Map<string, ConversationId>,
): Promise<TaskGraphSnapshot> {
	const nodes = request.map(snapshotNode);
	const order = validateTaskGraph(nodes);
	const context = options.context ?? BACKGROUND_CONTEXT;
	context.abortSignal?.throwIfAborted();

	const maxConcurrency = options.maxConcurrency ?? DEFAULT_TASK_GRAPH_CONCURRENCY;
	if (!Number.isInteger(maxConcurrency) || maxConcurrency < 1) {
		throw new Error(`maxConcurrency must be a positive integer, got ${maxConcurrency}`);
	}
	const failurePolicy: TaskGraphFailurePolicy = options.failurePolicy ?? "skipDependents";
	const injectDeps = options.injectDependencyContext !== false;
	const graphId = options.id?.trim() || `graph:${randomUUID().slice(0, 12)}`;
	const parent = parked ? options.parentConversation : undefined;
	const previous = parent
		? (await parent.readState(TaskGraphContextState, undefined, context)).graphs[graphId]
		: undefined;
	const createdAt = previous?.createdAt ?? Date.now();

	const nodeMap = new Map<string, TaskGraphNode<T>>();
	const results: Record<string, TaskGraphNodeResult> = Object.create(null);
	function resultFor(id: string): TaskGraphNodeResult {
		const result = results[id];
		if (!result) throw new Error(`Missing task graph result for ${id}`);
		return result;
	}
	for (const node of nodes) {
		nodeMap.set(node.id, node);
		results[node.id] = {
			id: node.id,
			...(node.title === undefined ? {} : { title: node.title }),
			...(node.role === undefined ? {} : { role: node.role }),
			dependsOn: [...(node.dependsOn ?? [])],
			status: "pending",
		};
	}

	const buildSnapshot = (status: TaskGraphSnapshot["status"], finishedAt?: number): TaskGraphSnapshot => ({
		id: graphId,
		status,
		createdAt,
		...(finishedAt === undefined ? {} : { finishedAt }),
		order,
		nodes: { ...results },
	});

	const persist = async (status: TaskGraphSnapshot["status"], finishedAt?: number): Promise<TaskGraphSnapshot> => {
		const snapshot = buildSnapshot(status, finishedAt);
		if (options.parentConversation) {
			await options.parentConversation.updateState(
				TaskGraphContextState,
				(current) => ({
					graphs: { ...current.graphs, [graphId]: snapshot },
				}),
				BACKGROUND_CONTEXT,
			);
		}
		notifyObserver(() => options.onUpdate?.(structuredClone(snapshot)));
		return snapshot;
	};

	if (parent && parked) {
		const children = await listSubagents(runtime, parent, context);
		const byId = new Map(children.map((child) => [child.id, child]));
		for (const node of nodes) {
			const child = byId.get(`${graphId}:${node.id}`);
			if (!child || child.parentRunId !== options.parentRunId) continue;
			if (child.status === "running") {
				if (!child.runId) continue;
				parked.set(child.runId, child.conversationId);
			}
			results[node.id] = {
				...resultFor(node.id),
				conversationId: child.conversationId,
				status: child.status,
				startedAt: child.createdAt,
				...(child.finishedAt === undefined ? {} : { finishedAt: child.finishedAt }),
				...(child.answerText === undefined ? {} : { answerText: child.answerText }),
				...(child.error === undefined ? {} : { error: child.error }),
			};
		}
	}
	await persist("running");

	const activeHandles = new Map<string, SubagentHandle<T>>();
	const runningPromises = new Map<string, Promise<void>>();
	let aborted = false;
	let failedFast =
		failurePolicy === "failFast" &&
		Object.values(results).some((r) => r.status === "failed" || r.status === "cancelled");

	const cleanupFailures: unknown[] = [];
	const halted = new AbortController();
	let cleanup: Promise<void> | undefined;
	const cancelAllActive = (reason: string) => {
		if (cleanup) return cleanup;
		const active = [...activeHandles.values()];
		const waiting = parked ? [...parked.entries()] : [];
		cleanup = Promise.resolve().then(async () => {
			const requests = [
				...active.map((handle) => handle.cancel(reason, BACKGROUND_CONTEXT)),
				...waiting.map(async ([runId, id]) =>
					(await runtime.openConversation(id, BACKGROUND_CONTEXT))?.abort({ runId, reason }, BACKGROUND_CONTEXT),
				),
			];
			for (const result of await Promise.allSettled(requests)) {
				if (result.status === "rejected") cleanupFailures.push(result.reason);
			}
		});
		halted.abort(new Error(reason));
		return cleanup;
	};
	if (failedFast) await cancelAllActive("Sibling task failed");
	const onAbort = () => {
		aborted = true;
		void cancelAllActive("Task graph aborted");
	};
	if (context.abortSignal?.aborted) onAbort();
	else context.abortSignal?.addEventListener("abort", onAbort, { once: true });

	const isTerminal = (status: TaskGraphNodeStatus) =>
		status === "completed" || status === "failed" || status === "skipped" || status === "cancelled";

	const markBlockedOrSkipped = () => {
		for (const id of order) {
			const res = resultFor(id);
			if (res.status !== "pending") continue;
			if (aborted || failedFast) {
				results[id] = { ...res, status: "cancelled", finishedAt: Date.now() };
				continue;
			}
			if (failurePolicy === "skipDependents") {
				const badDep = res.dependsOn.find((depId) => {
					const depStatus = resultFor(depId).status;
					return depStatus === "failed" || depStatus === "skipped" || depStatus === "cancelled";
				});
				if (badDep !== undefined) {
					results[id] = {
						...res,
						status: "skipped",
						error: `Skipped because dependency "${badDep}" did not complete`,
						finishedAt: Date.now(),
					};
				}
			}
		}
	};

	const readyNodes = (): TaskGraphNode<T>[] => {
		if (aborted || failedFast) return [];
		const ready: TaskGraphNode<T>[] = [];
		for (const id of order) {
			const res = resultFor(id);
			if (res.status !== "pending") continue;
			const depsSatisfied = res.dependsOn.every((depId) => {
				const depStatus = resultFor(depId).status;
				return failurePolicy === "continue" ? isTerminal(depStatus) : depStatus === "completed";
			});
			if (depsSatisfied) {
				const node = nodeMap.get(id);
				if (!node) throw new Error(`Unknown task graph node ${id}`);
				ready.push(node);
			}
		}
		return ready;
	};

	try {
		for (;;) {
			markBlockedOrSkipped();
			const ready = readyNodes();
			while (runningPromises.size + (parked?.size ?? 0) < maxConcurrency && ready.length > 0) {
				if (aborted || failedFast) break;
				const node = ready.shift();
				if (!node) break;
				const startedAt = Date.now();
				results[node.id] = { ...resultFor(node.id), status: "running", startedAt };

				await persist("running");
				const taskPromise = Promise.resolve().then(async () => {
					try {
						if (aborted || failedFast) {
							results[node.id] = { ...resultFor(node.id), status: "cancelled", finishedAt: Date.now() };
							return;
						}
						let input: UserInput;
						const deps = node.dependsOn;
						if (typeof node.input === "function") {
							input = structuredClone(
								node.input(Object.fromEntries((deps ?? []).map((id) => [id, structuredClone(resultFor(id))]))),
							);
						} else if (injectDeps && deps && deps.length > 0) {
							input = prependContextToUserInput(formatDependencyContext(deps, results), node.input);
						} else {
							input = node.input;
						}

						const handle = await spawnSubagent(runtime, {
							id: `${graphId}:${node.id}`,
							role: node.role ?? node.title ?? node.id,
							...(node.agent === undefined ? {} : { agent: node.agent }),
							input,
							...(options.maxDepth === undefined ? {} : { maxDepth: options.maxDepth }),
							...(options.parentConversation === undefined
								? {}
								: { parentConversation: options.parentConversation }),
							...(options.parentRunId === undefined ? {} : { parentRunId: options.parentRunId }),
							...(options.idempotencyKeyPrefix === undefined
								? {}
								: { idempotencyKey: `${options.idempotencyKeyPrefix}:${node.id}` }),
							metadata: { ...(node.metadata ?? {}), taskGraphId: graphId, taskGraphNodeId: node.id },
							context,
						});
						if (aborted || failedFast) {
							await handle.cancel("Task graph halted", BACKGROUND_CONTEXT).catch((error) => {
								cleanupFailures.push(error);
							});
							results[node.id] = {
								...resultFor(node.id),
								status: "cancelled",
								conversationId: handle.conversationId,
								finishedAt: Date.now(),
							};
							return;
						}
						results[node.id] = { ...resultFor(node.id), conversationId: handle.conversationId };

						if (parked && handle.runId) {
							parked.set(handle.runId, handle.conversationId);
							return;
						}
						activeHandles.set(node.id, handle);
						// The graph owns cancellation. A rejected cancel must also release the local wait.
						const outcome = await raceWithAbort(handle.wait(withoutAbortSignal(context)), halted.signal);
						activeHandles.delete(node.id);
						results[node.id] = {
							...resultFor(node.id),
							status: outcome.status,
							conversationId: outcome.conversationId,
							answerText: outcome.answerText,
							...(outcome.answer === undefined ? {} : { answer: outcome.answer }),
							...(outcome.error === undefined ? {} : { error: outcome.error }),
							finishedAt: Date.now(),
						};
						if (outcome.status !== "completed" && failurePolicy === "failFast" && !failedFast) {
							failedFast = true;
							await cancelAllActive(`Task "${node.id}" ${outcome.status}`);
						}
					} catch (error) {
						activeHandles.delete(node.id);
						const isAbortError = halted.signal.aborted;
						const message = errorMessage(error);
						results[node.id] = {
							...resultFor(node.id),
							status: isAbortError ? "cancelled" : "failed",
							error: message,
							finishedAt: Date.now(),
						};
						if (!isAbortError && failurePolicy === "failFast" && !failedFast) {
							failedFast = true;
							await cancelAllActive(`Task "${node.id}" failed`);
						}
					} finally {
						runningPromises.delete(node.id);
					}
				});
				runningPromises.set(node.id, taskPromise);
			}

			if (runningPromises.size === 0) {
				markBlockedOrSkipped();
				break;
			}
			await Promise.race(runningPromises.values());
			if (runningPromises.size) await persist("running");
		}
	} catch (error) {
		failedFast = true;
		await cancelAllActive("Task graph checkpoint failed");
		await Promise.allSettled(runningPromises.values());
		if (cleanupFailures.length)
			throw new AggregateError([error, ...cleanupFailures], "Graph save and cancellation failed");
		throw error;
	} finally {
		context.abortSignal?.removeEventListener("abort", onAbort);
		await cleanup;
	}
	if (cleanupFailures.length) throw new AggregateError(cleanupFailures, "Task graph cancellation failed");

	if (parked?.size) return persist("running");
	const allResults = Object.values(results);
	const finalStatus: TaskGraphSnapshot["status"] = aborted
		? "cancelled"
		: allResults.some((r) => r.status === "failed")
			? "failed"
			: allResults.some((r) => r.status === "cancelled")
				? "cancelled"
				: "completed";
	return persist(finalStatus, Date.now());
}
