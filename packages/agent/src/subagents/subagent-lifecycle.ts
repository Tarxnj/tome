import type { AssistantMessage, TextContent } from "@tome/ai";
import { BACKGROUND_CONTEXT, type Context } from "@tome/core/context";
import { randomUUID } from "@tome/core/host";
import { AssistantEntry } from "../conversations/entries.ts";
import { defineState } from "../conversations/state.ts";
import type { ConversationStore } from "../store/conversation-store.ts";
import type { AgentBlueprint } from "../extensions/agent-definitions.ts";
import type { AgentRuntime, Conversation } from "../runtime/agent-runtime.ts";
import type { AgentChange } from "../agents/agent-options.ts";
import type { ConversationId, EntryId, SubmissionId } from "../conversations/record-ids.ts";
import type { Cursor, SubmissionSettlement, UsageState, UserInput } from "../conversations/conversation-records.ts";
import type { JsonObject } from "@tome/core/json";
import type { ToolRegistration } from "../tools/tool-execution.ts";

/** Conversation state namespace for subagent relationships. */
export const SUBAGENT_STATE_NS = "agent.subagents";
/** Delegation depth used when a caller sets no smaller or larger limit. */
export const DEFAULT_MAX_SUBAGENT_DEPTH = 4;

/** Whether delegated work is active or how it ended. */
export type SubagentStatus = "running" | "completed" | "failed" | "cancelled";

/** Saved identity and progress of one delegated agent. */
export type SubagentRecord = {
	readonly submissionId?: SubmissionId;
	readonly turns?: number;
	readonly id: string;
	readonly conversationId: ConversationId;
	readonly runId?: string;
	readonly parentConversationId?: ConversationId;
	readonly parentRunId?: string;
	readonly owned?: boolean;
	readonly role?: string;
	readonly depth: number;
	readonly status: SubagentStatus;
	readonly createdAt: number;
	readonly finishedAt?: number;
	readonly answerText?: string;
	readonly error?: string;
};

/** Relationships used to track delegation across conversations. */
export type SubagentState = {
	readonly parentConversationId?: ConversationId;
	readonly depth: number;
	readonly role?: string;
	readonly children: readonly SubagentRecord[];
};

/** Typed access to the subagent state stored on a conversation. */
export const SubagentContextState = defineState<SubagentState>({
	namespace: SUBAGENT_STATE_NS,
	forkPolicy: "initial",
	initial: () => ({ depth: 0, children: [] }),
});

/** The task, configuration and delegation options for a child conversation. */
export type SubagentSpec<T extends ToolRegistration = ToolRegistration> = {
	readonly id?: string;
	readonly role?: string;
	readonly agent?: AgentBlueprint<T> | AgentChange;
	readonly input: UserInput;
	/** Include the parent history through this entry. Choose a complete turn boundary. */
	readonly forkAt?: EntryId;
	/** Runs before admission of the first input. Host initialization must be idempotent on a retried spawn. */
	readonly prepareConversation?: (conversation: Conversation<T>, context: Context) => Promise<void>;
	readonly maxDepth?: number;
	/** Whether the parent owns this subagent (abort cascades to it and parent waits until it finishes). Defaults to true when a parent exists. */
	readonly owned?: boolean;
	readonly parentRunId?: string;
	readonly inheritModel?: boolean;
	readonly inheritCwd?: boolean;
	readonly metadata?: JsonObject;
	readonly idempotencyKey?: string;
	readonly context?: Context;
};

/** The outcome of a delegated conversation. */
export type SubagentResult = {
	readonly id: string;
	readonly conversationId: ConversationId;
	readonly parentConversationId?: ConversationId;
	readonly role?: string;
	readonly depth: number;
	readonly status: Exclude<SubagentStatus, "running">;
	readonly answerText: string;
	readonly answer?: AssistantMessage;
	readonly error?: string;
	readonly turns: number;
	readonly usage: UsageState;
};

/** Inspect or await an already started subagent. */
export interface SubagentHandle<T extends ToolRegistration = ToolRegistration> {
	readonly id: string;
	readonly conversationId: ConversationId;
	readonly runId?: string;
	readonly parentConversationId?: ConversationId;
	readonly role?: string;
	readonly depth: number;
	status(context?: Context): Promise<SubagentStatus>;
	wait(context?: Context): Promise<SubagentResult>;
	cancel(reason?: string, context?: Context): Promise<void>;
	conversation(context?: Context): Promise<Conversation<T> | undefined>;
}

export function isAgentBlueprint<T extends ToolRegistration>(
	value: AgentBlueprint<T> | AgentChange | undefined,
): value is AgentBlueprint<T> {
	return (
		value !== undefined &&
		typeof value === "object" &&
		"name" in value &&
		typeof value.name === "string" &&
		"config" in value &&
		"extensions" in value &&
		Array.isArray(value.extensions)
	);
}

/** Read the text portions of an assistant response, ignoring other content blocks. */
export function extractAssistantText(message: AssistantMessage | undefined): string {
	if (!message) return "";
	return message.content
		.filter((part): part is TextContent => part.type === "text")
		.map((part) => part.text)
		.join("")
		.trim();
}

function emptyUsageState(): UsageState {
	return { models: {}, tools: {} };
}

function settledOutcome(result: SubagentResult, settlement?: SubmissionSettlement): SubagentResult {
	if (settlement?.status !== "unanswered") return result;
	return {
		...result,
		status: settlement.reason === "aborted" ? "cancelled" : "failed",
		error: result.error ?? settlement.error ?? settlement.reason ?? "Subagent unanswered",
	};
}

async function readChildOutcome(
	child: Conversation,
	id: string,
	parentConversationId: ConversationId | undefined,
	role: string | undefined,
	depth: number,
	context: Context,
): Promise<SubagentResult> {
	let answer: AssistantMessage | undefined;
	let turns = 0;
	let cursor: Cursor | undefined;
	do {
		const page = await child.entries({ order: "descending" }, 250, cursor, context);
		for (const entry of page.items) {
			if (entry.conversationId === child.id && AssistantEntry.is(entry)) {
				turns++;
				if (!answer) answer = entry.model?.[0] as AssistantMessage | undefined;
			}
		}
		cursor = page.next;
	} while (cursor !== undefined);
	const usage = await child.usage(context);
	const result = {
		id,
		conversationId: child.id,
		...(parentConversationId === undefined ? {} : { parentConversationId }),
		...(role === undefined ? {} : { role }),
		depth,
		answerText: extractAssistantText(answer),
		turns,
		usage,
	};
	if (!answer) {
		return { ...result, status: "failed", error: "Subagent finished without producing an assistant response" };
	}
	if (answer.stopReason === "aborted") {
		return { ...result, answer, status: "cancelled", error: answer.errorMessage ?? "Cancelled" };
	}
	if (answer.stopReason === "error" || answer.errorMessage) {
		return { ...result, answer, status: "failed", error: answer.errorMessage ?? "Subagent failed" };
	}
	return { ...result, answer, status: "completed" };
}

export async function ownedSubagentRunIds(
	store: ConversationStore,
	conversationId: ConversationId,
	parentRunId: string,
	context: Context,
): Promise<readonly string[]> {
	const state = await store.getState<SubagentState>(conversationId, SUBAGENT_STATE_NS, undefined, context);
	const owned = (state?.children ?? []).filter(
		(child) => child.owned !== false && child.parentRunId === parentRunId && child.status === "running",
	);
	const ids = await Promise.all(
		owned.map(async (child) => child.runId ?? (await store.getActiveRun(child.conversationId, context))?.runId),
	);
	return ids.filter((id): id is string => id !== undefined);
}

async function updateParentChildRecord(
	parentConversation: Conversation | undefined,
	record: SubagentRecord,
	context: Context,
): Promise<void> {
	if (!parentConversation) return;
	await parentConversation.updateState(
		SubagentContextState,
		(current) => {
			const idx = current.children.findIndex((item) => item.conversationId === record.conversationId);
			if (idx >= 0 && current.children[idx]?.status !== "running" && record.status === "running") return current;
			const children =
				idx === -1
					? [...current.children, record]
					: [...current.children.slice(0, idx), record, ...current.children.slice(idx + 1)];
			return { ...current, children };
		},
		context,
	);
}

/** Start work in a separate conversation and return a handle before it finishes. */
export async function spawnSubagent<T extends ToolRegistration = ToolRegistration>(
	runtime: AgentRuntime<T>,
	options: SubagentSpec<T> & { readonly parentConversation?: Conversation },
): Promise<SubagentHandle<T>> {
	const context = options.context ?? BACKGROUND_CONTEXT;
	context.abortSignal?.throwIfAborted();
	const parent = options.parentConversation;
	const maxDepth = options.maxDepth ?? DEFAULT_MAX_SUBAGENT_DEPTH;
	if (!Number.isInteger(maxDepth) || maxDepth < 1) {
		throw new Error(`maxDepth must be a positive integer, got ${maxDepth}`);
	}

	let parentDepth = 0;
	let inheritedAgent: AgentChange = {};
	if (parent) {
		const [parentSubState, parentAgent] = await Promise.all([
			parent.readState(SubagentContextState, undefined, context),
			parent.agent(context),
		]);
		parentDepth = parentSubState.depth;
		if (parentDepth >= maxDepth) {
			throw new Error(`Maximum subagent nesting depth (${maxDepth}) reached`);
		}
		inheritedAgent = {
			...(options.inheritModel !== false && parentAgent.model !== undefined ? { model: parentAgent.model } : {}),
			...(options.inheritModel !== false ? { thinkingLevel: parentAgent.thinkingLevel } : {}),
			...(options.inheritCwd !== false && parentAgent.cwd !== undefined ? { cwd: parentAgent.cwd } : {}),
		};
	}

	const depth = parent ? parentDepth + 1 : 1;
	const owned = options.owned ?? parent !== undefined;
	const parentRunId =
		options.parentRunId ?? (parent ? (await runtime.store.getActiveRun(parent.id, context))?.runId : undefined);
	const ownerRunId =
		owned && runtime.engine.startRunForOwner && runtime.store.listOwnedConversations ? parentRunId : undefined;
	let id =
		options.id?.trim() ||
		(options.idempotencyKey ? `sub:${options.idempotencyKey}` : `sub:${randomUUID().slice(0, 12)}`);
	const createdAt = Date.now();
	const childMetadata: JsonObject = {
		...(options.metadata ?? {}),
		subagentId: id,
		subagentDepth: depth,
		...(options.role === undefined ? {} : { subagentRole: options.role }),
		...(parent === undefined ? {} : { parentConversationId: Number(parent.id) }),
		...(parentRunId === undefined ? {} : { parentRunId }),
	};
	const createIdempotencyKey =
		options.idempotencyKey !== undefined &&
		(options.forkAt !== undefined
			? runtime.store.supportsIdempotentForks
			: runtime.store.supportsIdempotentConversationCreation)
			? parent
				? JSON.stringify(["subagent", parent.id, parentRunId ?? null, options.idempotencyKey])
				: options.idempotencyKey
			: undefined;

	let childConversation: Conversation<T>;
	if (options.forkAt !== undefined) {
		if (!parent) throw new Error("A fork requires a parent conversation");
		if (isAgentBlueprint(options.agent)) throw new Error("Use agent settings instead of a blueprint when forking");
		childConversation = await parent.fork(
			options.forkAt,
			{
				agent: { ...inheritedAgent, ...options.agent },
				metadata: childMetadata,
				...(ownerRunId === undefined ? {} : { ownerRunId }),
				...(options.idempotencyKey === undefined
					? {}
					: { idempotencyKey: createIdempotencyKey ?? options.idempotencyKey }),
			},
			context,
		);
	} else if (isAgentBlueprint(options.agent)) {
		const bp = options.agent;
		const overrideAgent: AgentChange = {
			...(bp.config.model === undefined && inheritedAgent.model !== undefined
				? { model: inheritedAgent.model }
				: {}),
			...(bp.config.thinkingLevel === undefined && inheritedAgent.thinkingLevel !== undefined
				? { thinkingLevel: inheritedAgent.thinkingLevel }
				: {}),
			...(bp.config.cwd === undefined && inheritedAgent.cwd !== undefined ? { cwd: inheritedAgent.cwd } : {}),
		};
		childConversation = await runtime.fromAgent(
			bp,
			{
				...(Object.keys(overrideAgent).length > 0 ? { agent: overrideAgent } : {}),
				metadata: childMetadata,
				...(ownerRunId === undefined ? {} : { ownerRunId }),
				...(createIdempotencyKey === undefined ? {} : { idempotencyKey: createIdempotencyKey }),
			},
			context,
		);
	} else {
		const mergedAgent: AgentChange = {
			...inheritedAgent,
			...(options.agent ?? {}),
		};
		childConversation = await runtime.createConversation(
			{
				...(Object.keys(mergedAgent).length > 0 ? { agent: mergedAgent } : {}),
				metadata: childMetadata,
				...(ownerRunId === undefined ? {} : { ownerRunId }),
				...(createIdempotencyKey === undefined ? {} : { idempotencyKey: createIdempotencyKey }),
			},
			context,
		);
	}

	await options.prepareConversation?.(childConversation, context);

	const existingParentRecord = parent
		? (await parent.readState(SubagentContextState, undefined, context)).children.find(
				(item) => item.conversationId === childConversation.id,
			)
		: undefined;
	if (existingParentRecord) id = existingParentRecord.id;

	if (!existingParentRecord) {
		await childConversation.updateState(
			SubagentContextState,
			(current) => ({
				...current,
				...(parent === undefined ? {} : { parentConversationId: parent.id }),
				depth,
				...(options.role === undefined ? {} : { role: options.role }),
			}),
			context,
		);
	}

	const initialRecord: SubagentRecord = {
		id,
		conversationId: childConversation.id,
		...(existingParentRecord?.runId === undefined ? {} : { runId: existingParentRecord.runId }),
		...(parent === undefined ? {} : { parentConversationId: parent.id }),
		...(parentRunId === undefined ? {} : { parentRunId }),
		owned,
		...(options.role === undefined ? {} : { role: options.role }),
		depth,
		status:
			existingParentRecord && existingParentRecord.status !== "running" ? existingParentRecord.status : "running",
		createdAt: existingParentRecord?.createdAt ?? createdAt,
		...(existingParentRecord?.finishedAt === undefined ? {} : { finishedAt: existingParentRecord.finishedAt }),
		...(existingParentRecord?.answerText === undefined ? {} : { answerText: existingParentRecord.answerText }),
		...(existingParentRecord?.error === undefined ? {} : { error: existingParentRecord.error }),
	};
	await updateParentChildRecord(parent, initialRecord, context);
	let submissionHandle: Awaited<ReturnType<Conversation["submit"]>>;
	try {
		submissionHandle = await childConversation.submit(
			{
				type: "input",
				content: options.input,
				...(options.idempotencyKey === undefined ? {} : { requestId: `subagent:${options.idempotencyKey}` }),
			},
			context,
		);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		await updateParentChildRecord(
			parent,
			{
				id,
				conversationId: childConversation.id,
				...(parent === undefined ? {} : { parentConversationId: parent.id }),
				...(parentRunId === undefined ? {} : { parentRunId }),
				owned,
				...(options.role === undefined ? {} : { role: options.role }),
				depth,
				status: "failed",
				createdAt: existingParentRecord?.createdAt ?? createdAt,
				finishedAt: Date.now(),
				error: message,
			},
			BACKGROUND_CONTEXT,
		);
		throw error;
	}

	const childRunId = submissionHandle.runId ?? existingParentRecord?.runId;
	const admitted = {
		...initialRecord,
		submissionId: submissionHandle.id,
		...(childRunId === undefined ? {} : { runId: childRunId }),
	};
	await updateParentChildRecord(parent, admitted, context);
	let settledResult: SubagentResult | undefined;
	const settlePromise = (async (): Promise<SubagentResult> => {
		try {
			const settled = await submissionHandle.wait(BACKGROUND_CONTEXT);
			const result = await readChildOutcome(
				childConversation,
				id,
				parent?.id,
				options.role,
				depth,
				BACKGROUND_CONTEXT,
			);
			const finalResult = settledOutcome(result, settled.settlement);
			settledResult = finalResult;
			await updateParentChildRecord(
				parent,
				{
					...admitted,
					turns: finalResult.turns,
					status: finalResult.status,
					finishedAt: Date.now(),
					...(finalResult.answerText ? { answerText: finalResult.answerText } : {}),
					...(finalResult.error === undefined ? {} : { error: finalResult.error }),
				},
				BACKGROUND_CONTEXT,
			);
			return finalResult;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			const failed: SubagentResult = {
				id,
				conversationId: childConversation.id,
				...(parent === undefined ? {} : { parentConversationId: parent.id }),
				...(options.role === undefined ? {} : { role: options.role }),
				depth,
				status: "failed",
				answerText: "",
				error: message,
				turns: 0,
				usage: emptyUsageState(),
			};
			settledResult = failed;
			await updateParentChildRecord(
				parent,
				{ ...admitted, status: "failed", finishedAt: Date.now(), error: message },
				BACKGROUND_CONTEXT,
			);
			return failed;
		}
	})();

	void settlePromise.catch(() => {});

	const cancelChild = async (reason = "Cancelled", ctx: Context = BACKGROUND_CONTEXT): Promise<void> => {
		await childConversation.abort(reason, ctx);
	};

	return {
		id,
		conversationId: childConversation.id,
		...(childRunId === undefined ? {} : { runId: childRunId }),
		...(parent === undefined ? {} : { parentConversationId: parent.id }),
		...(options.role === undefined ? {} : { role: options.role }),
		depth,
		async status(ctx = BACKGROUND_CONTEXT): Promise<SubagentStatus> {
			if (settledResult) return settledResult.status;
			const snap = await childConversation.snapshot({ limit: 1 }, ctx);
			if (snap.activeRun) return "running";
			const resolved = await settlePromise;
			return resolved.status;
		},
		async wait(ctx = BACKGROUND_CONTEXT): Promise<SubagentResult> {
			if (settledResult) return settledResult;
			const signal = ctx.abortSignal;
			if (!signal) return settlePromise;
			if (signal.aborted) {
				await cancelChild("Parent aborted", BACKGROUND_CONTEXT);
				throw signal.reason ?? new Error("Aborted");
			}
			return new Promise<SubagentResult>((resolve, reject) => {
				const onAbort = () => {
					void cancelChild("Parent aborted", BACKGROUND_CONTEXT).catch(reject);
					reject(signal.reason ?? new Error("Aborted"));
				};
				signal.addEventListener("abort", onAbort, { once: true });
				settlePromise.then(
					(value) => {
						signal.removeEventListener("abort", onAbort);
						resolve(value);
					},
					(err) => {
						signal.removeEventListener("abort", onAbort);
						reject(err);
					},
				);
			});
		},
		cancel: cancelChild,
		conversation: (ctx = BACKGROUND_CONTEXT) => runtime.openConversation(childConversation.id, ctx),
	};
}

/** Look up agents delegated by a parent conversation. */
export async function listSubagents<T extends ToolRegistration = ToolRegistration>(
	runtime: AgentRuntime<T>,
	parentConversation: Conversation,
	context: Context = BACKGROUND_CONTEXT,
): Promise<readonly SubagentRecord[]> {
	const state = await parentConversation.readState(SubagentContextState, undefined, context);
	const refreshedByConversation = new Map<ConversationId, SubagentRecord>();
	for (const record of state.children) {
		if (record.status !== "running") {
			continue;
		}
		const child = await runtime.openConversation(record.conversationId, context);
		if (!child) {
			refreshedByConversation.set(record.conversationId, {
				...record,
				status: "failed",
				finishedAt: Date.now(),
				error: "Child conversation missing",
			});
			continue;
		}
		const submission =
			record.submissionId === undefined
				? undefined
				: await runtime.store.getSubmission(record.submissionId, context);
		if (submission ? !submission.settlement : (await child.snapshot({ limit: 1 }, context)).activeRun) continue;
		const outcome = settledOutcome(
			await readChildOutcome(child, record.id, parentConversation.id, record.role, record.depth, context),
			submission?.settlement,
		);
		refreshedByConversation.set(record.conversationId, {
			...record,
			turns: outcome.turns,
			status: outcome.status,
			finishedAt: Date.now(),
			...(outcome.answerText ? { answerText: outcome.answerText } : {}),
			...(outcome.error === undefined ? {} : { error: outcome.error }),
		});
	}
	if (refreshedByConversation.size > 0) {
		const merged = await parentConversation
			.updateState(
				SubagentContextState,
				(current) => ({
					...current,
					children: current.children.map((item) => {
						if (item.status !== "running") return item;
						return refreshedByConversation.get(item.conversationId) ?? item;
					}),
				}),
				context,
			)
			.catch(() => undefined);
		if (merged) return merged.children;
	}
	return state.children.map((item) =>
		item.status === "running" ? (refreshedByConversation.get(item.conversationId) ?? item) : item,
	);
}

/** Request cancellation of active delegated work. */
export async function cancelSubagents<T extends ToolRegistration = ToolRegistration>(
	runtime: AgentRuntime<T>,
	parentConversation: Conversation,
	reason = "Parent conversation aborted",
	context: Context = BACKGROUND_CONTEXT,
): Promise<number> {
	const state = await parentConversation.readState(SubagentContextState, undefined, context);
	let cancelled = 0;
	const errors: unknown[] = [];
	for (const childRecord of state.children) {
		if (childRecord.owned === false || childRecord.status !== "running") continue;
		try {
			const child = await runtime.openConversation(childRecord.conversationId, context);
			if (!child) continue;
			await child.abort(reason, context);
			cancelled++;
		} catch (error) {
			context.abortSignal?.throwIfAborted();
			errors.push(error);
		}
	}
	if (errors.length === 1) throw errors[0];
	if (errors.length) throw new AggregateError(errors, "Could not cancel all owned subagents");
	return cancelled;
}
