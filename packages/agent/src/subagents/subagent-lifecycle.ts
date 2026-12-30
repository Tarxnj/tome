import { errorMessage } from "../errors.ts";
import type { AssistantMessage, TextContent } from "@tome/ai";
import { awaitWithContext, BACKGROUND_CONTEXT, withContextValue, type Context } from "@tome/kit/context";
import { randomUUID, raceWithAbort } from "@tome/kit/platform";
import { AssistantEntry, ResetEntry, UserEntry } from "../conversations/entries.ts";
import { defineState, updateDefinedState } from "../conversations/state.ts";
import { recordAdmission } from "../runtime/submission-service.ts";
import { MemoryConversationStore } from "../store/memory-conversation-store.ts";
import type { ConversationStore } from "../store/conversation-store.ts";
import type { AgentBlueprint } from "../extensions/agent-definitions.ts";
import type { AgentRuntime, Conversation } from "../runtime/agent-runtime.ts";
import type { AgentChange } from "../agents/agent-options.ts";
import type { ConversationId, EntryId, SubmissionId } from "../conversations/record-ids.ts";
import type {
	Cursor,
	SubmissionRecord,
	SubmissionSettlement,
	UsageState,
	UserInput,
} from "../conversations/conversation-records.ts";
import type { JsonObject } from "@tome/kit/json";
import type { ToolRegistration } from "../tools/tool-execution.ts";

/** Conversation state namespace for subagent relationships. */
export const SUBAGENT_STATE_NS = "agent.subagents";
/** Delegation depth used when a caller sets no smaller or larger limit. */
export const DEFAULT_MAX_SUBAGENT_DEPTH = 4;

/** Whether delegated work is active or how it ended. */
export type SubagentStatus = "running" | "completed" | "failed" | "cancelled";

/** Saved identity and progress of one delegated agent. */
export type SubagentRecord = {
	readonly admissionPending?: true;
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

// Keep executable extensions by identity and freeze their selection and configuration at submission.
export function snapshotAgent<T extends ToolRegistration>(agent: AgentBlueprint<T> | AgentChange) {
	return isAgentBlueprint(agent)
		? { name: agent.name, config: structuredClone(agent.config), extensions: [...agent.extensions] }
		: structuredClone(agent);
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

function settledOutcome(result: SubagentResult, settlement?: SubmissionSettlement): SubagentResult {
	if (settlement?.status !== "unanswered") return result;
	const cancelled = settlement.reason === "aborted";
	const detail = cancelled && result.status !== "cancelled" ? "Cancelled" : result.error;
	return {
		...result,
		status: cancelled ? "cancelled" : "failed",
		error: settlement.error ?? detail ?? settlement.reason,
	};
}

async function readChildOutcome(
	child: Conversation,
	id: string,
	parentConversationId: ConversationId | undefined,
	role: string | undefined,
	depth: number,
	context: Context,
	submission?: SubmissionRecord,
): Promise<SubagentResult> {
	const start = submission?.entryId;
	const end = submission?.settlement?.status === "done" ? submission.settlement.answerEntryId : undefined;
	const range = {
		order: "ascending" as const,
		...(start === undefined ? {} : { minEntryId: start }),
		...(end === undefined ? {} : { maxEntryId: end }),
	};
	let answer: AssistantMessage | undefined;
	let turns = 0;
	let requireRunMatch = false;
	let cursor: Cursor | undefined;
	history: do {
		if (start === undefined && submission?.settlement?.status === "unanswered") break;
		const page = await child.entries(range, 250, cursor, context);
		for (const entry of page.items) {
			if (entry.conversationId !== child.id) continue;
			if (end === undefined && start !== undefined && entry.id > start) {
				if (ResetEntry.is(entry)) break history;
				if (UserEntry.is(entry) || entry.model?.some((message) => message.role === "user")) requireRunMatch = true;
			}
			if (!AssistantEntry.is(entry)) continue;
			if (submission?.runId !== undefined && entry.data?.runId !== undefined) {
				if (submission.runId !== entry.data.runId) break history;
			} else if (requireRunMatch) break history;
			turns++;
			if (end !== undefined && end !== entry.id) continue;
			const message = entry.model?.find((message) => message.role === "assistant");
			if (message) answer = message;
			if (
				submission?.settlement?.status === "unanswered" &&
				(answer?.stopReason === "aborted" || answer?.stopReason === "error")
			)
				requireRunMatch = true;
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

export async function delegationPredatesCall(
	store: ConversationStore,
	conversationId: ConversationId,
	runId: string,
	callId: string,
	assistantId: EntryId,
	context: Context,
): Promise<boolean> {
	const state = await store.getState<SubagentState>(conversationId, SUBAGENT_STATE_NS, undefined, context);
	const child = state?.children.find((c) => c.parentRunId === runId && c.id === `sub:${runId}:${callId}`);
	if (child?.submissionId === undefined) return false;
	// Store entry IDs increase across conversations. A child admitted before this request belongs to an earlier turn.
	const input = await store.getSubmission(child.submissionId, context);
	return input?.entryId !== undefined && input.entryId < assistantId;
}

export async function ownedSubagents(
	store: ConversationStore,
	conversationId: ConversationId,
	parentRunId: string,
	context: Context,
): Promise<readonly SubagentRecord[]> {
	const state = await store.getState<SubagentState>(conversationId, SUBAGENT_STATE_NS, undefined, context);
	return (state?.children ?? []).filter(
		(child) => child.owned !== false && child.parentRunId === parentRunId && child.status === "running",
	);
}

export async function pendingSubagentRuns(
	store: ConversationStore,
	conversationId: ConversationId,
	parentRunId: string,
	recovered: boolean,
	context: Context,
): Promise<readonly string[] | undefined> {
	const owned = await ownedSubagents(store, conversationId, parentRunId, context);
	const waits = await Promise.all(
		owned.map(async (request) => {
			const record = localChildRecord(store, request);
			if (record.admissionPending && !recovered) return { runId: undefined };
			// A reclaimed tool may never replay. Close its unadmitted request or wait for the receipt that won.
			const child = record.admissionPending
				? await childCancellationTarget(store, record, "Interrupted before subagent admission", context)
				: record;
			if (!child || child === "cancelled") return;
			if (child.submissionId === undefined) {
				const active = await store.getActiveRun(child.conversationId, context);
				if (child.runId === undefined || child.runId === active?.runId) return active;
				return undefined;
			}
			// Read the possible predecessor first. The delegated input may have started or settled since.
			const predecessor = child.runId ?? (await store.getActiveRun(child.conversationId, context))?.runId;
			const submission = await store.getSubmission(child.submissionId, context);
			if (submission?.conversationId !== child.conversationId || submission.settlement) return;
			return { runId: submission.runId ?? predecessor };
		}),
	);
	context.abortSignal?.throwIfAborted();
	if (waits.every((wait) => wait === undefined)) return;
	return waits.flatMap((wait) => (wait?.runId === undefined ? [] : [wait.runId]));
}

type LocalAdmission = {
	readonly promise: Promise<SubagentRecord | undefined>;
	receipt?: SubagentRecord;
};

const pendingAdmissions = new WeakMap<ConversationStore, Map<ConversationId, LocalAdmission>>();

function localChildRecord(store: ConversationStore, child: SubagentRecord): SubagentRecord {
	if (!child.admissionPending) return child;
	return pendingAdmissions.get(store)?.get(child.conversationId)?.receipt ?? child;
}

function trackLocalAdmission(store: ConversationStore, child: ConversationId) {
	if (store.transaction && !(store instanceof MemoryConversationStore)) return;
	const pending = pendingAdmissions.get(store) ?? new Map<ConversationId, LocalAdmission>();
	pendingAdmissions.set(store, pending);
	const { promise, resolve } = Promise.withResolvers<SubagentRecord | undefined>();
	const admission: LocalAdmission = { promise };
	pending.set(child, admission);
	return {
		resolve(record: SubagentRecord) {
			admission.receipt = record;
			resolve(record);
		},
		close() {
			resolve(undefined);
			if (pending.get(child) === admission) pending.delete(child);
		},
	};
}

function withChild(current: SubagentState, record: SubagentRecord): SubagentState {
	const idx = current.children.findIndex((item) => item.conversationId === record.conversationId);
	const previous = current.children[idx];
	if (previous?.status === "cancelled" && previous.submissionId === undefined && previous.runId === undefined) {
		if (record.status === "running") throw new DOMException(previous.error ?? "Cancelled", "AbortError");
		return current;
	}
	if (previous && record.submissionId === undefined && previous.submissionId !== undefined) return current;
	if (previous && previous.status !== "running" && record.status === "running") {
		const retry = previous.status === "failed" && previous.submissionId === undefined && previous.runId === undefined;
		if (!retry) return current;
	}
	const children =
		idx === -1
			? [...current.children, record]
			: [...current.children.slice(0, idx), record, ...current.children.slice(idx + 1)];
	return { ...current, children };
}

async function updateParentChildRecord(
	parentConversation: Conversation | undefined,
	record: SubagentRecord,
	context: Context,
): Promise<void> {
	await parentConversation?.updateState(SubagentContextState, (current) => withChild(current, record), context);
}

export async function childCancellationTarget(
	store: ConversationStore,
	child: SubagentRecord,
	reason: string,
	context: Context,
): Promise<SubagentRecord | "cancelled" | undefined> {
	if (!child.admissionPending) return child;
	const pending = pendingAdmissions.get(store)?.get(child.conversationId);
	if (pending) return awaitWithContext(pending.promise, context);
	if (child.parentConversationId === undefined) return;
	const state = await updateDefinedState(
		store,
		child.parentConversationId,
		SubagentContextState,
		(current) => {
			const target = current.children.find((item) => item.conversationId === child.conversationId);
			if (!target?.admissionPending || target.status !== "running") return current;
			const { admissionPending, ...record } = target;
			return withChild(current, { ...record, status: "cancelled", finishedAt: Date.now(), error: reason });
		},
		context,
	);
	const latest = state.children.find((record) => record.conversationId === child.conversationId);
	if (latest?.status === "cancelled" && latest.submissionId === undefined) return "cancelled";
	return latest?.status === "running" && latest.submissionId !== undefined ? latest : undefined;
}

/** Start work in a separate conversation and return a handle before it finishes. */
export async function spawnSubagent<T extends ToolRegistration = ToolRegistration>(
	runtime: AgentRuntime<T>,
	request: SubagentSpec<T> & { readonly parentConversation?: Conversation },
): Promise<SubagentHandle<T>> {
	const context = request.context ?? BACKGROUND_CONTEXT;
	context.abortSignal?.throwIfAborted();
	const options = {
		...request,
		input: structuredClone(request.input),
		...(request.metadata && { metadata: structuredClone(request.metadata) }),
		...(request.agent && { agent: snapshotAgent(request.agent) }),
	};
	const { parentConversation: parent, idempotencyKey } = options;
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
	let id = options.id?.trim() || (idempotencyKey ? `sub:${idempotencyKey}` : `sub:${randomUUID().slice(0, 12)}`);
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
		parent && idempotencyKey !== undefined
			? JSON.stringify(["subagent", parent.id, parentRunId ?? null, idempotencyKey])
			: idempotencyKey;
	const childOptions = {
		metadata: childMetadata,
		...(ownerRunId === undefined ? {} : { ownerRunId }),
		...(createIdempotencyKey === undefined ? {} : { idempotencyKey: createIdempotencyKey }),
	};

	let childConversation: Conversation<T>;
	if (options.forkAt !== undefined) {
		if (!parent) throw new Error("A fork requires a parent conversation");
		if (isAgentBlueprint(options.agent)) throw new Error("Use agent settings instead of a blueprint when forking");
		childConversation = await parent.fork(
			options.forkAt,
			{ ...childOptions, agent: { ...inheritedAgent, ...options.agent } },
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
				...childOptions,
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
				...childOptions,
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
		...(parent === undefined ? {} : { parentConversationId: parent.id }),
		...(parentRunId === undefined ? {} : { parentRunId }),
		owned,
		...(options.role === undefined ? {} : { role: options.role }),
		depth,
		status: "running",
		createdAt: existingParentRecord?.createdAt ?? createdAt,
	};
	const admission = parent && trackLocalAdmission(runtime.store, childConversation.id);
	const admittedRecord = ({
		id,
		runId = existingParentRecord?.runId,
	}: Pick<SubmissionRecord, "id" | "runId">): SubagentRecord => ({
		...initialRecord,
		submissionId: id,
		...(runId === undefined ? {} : { runId }),
	});
	let submissionHandle: Awaited<ReturnType<Conversation["submit"]>>;
	let admitted: SubagentRecord;
	let recorded = false;
	try {
		if (existingParentRecord?.submissionId === undefined && existingParentRecord?.runId === undefined)
			await updateParentChildRecord(parent, { ...initialRecord, admissionPending: true }, context);
		let submitContext = context;
		if (parent && !admission) {
			submitContext = withContextValue(
				recordAdmission,
				async (store, submission) => {
					const record = admittedRecord(submission);
					await updateDefinedState(
						store,
						parent.id,
						SubagentContextState,
						(current) => withChild(current, record),
						context,
					);
					recorded = true;
				},
				context,
			);
		}
		try {
			submissionHandle = await childConversation.submit(
				{
					type: "input",
					content: options.input,
					...(idempotencyKey === undefined ? {} : { requestId: `subagent:${idempotencyKey}` }),
				},
				submitContext,
			);
		} catch (error) {
			await updateParentChildRecord(
				parent,
				{ ...initialRecord, status: "failed", finishedAt: Date.now(), error: errorMessage(error) },
				BACKGROUND_CONTEXT,
			);
			throw error;
		}
		admitted = admittedRecord(submissionHandle);
		admission?.resolve(admitted);
	} catch (error) {
		admission?.close();
		throw error;
	}
	const childRunId = admitted.runId;
	let settledResult: SubagentResult | undefined;
	const settlePromise = (async (): Promise<SubagentResult> => {
		const settled = await submissionHandle.wait(BACKGROUND_CONTEXT);
		const result = await readChildOutcome(
			childConversation,
			id,
			parent?.id,
			options.role,
			depth,
			BACKGROUND_CONTEXT,
			settled,
		);
		const finalResult = settledOutcome(result, settled.settlement);
		await updateParentChildRecord(
			parent,
			{
				...admitted,
				...(settled.runId === undefined ? {} : { runId: settled.runId }),
				turns: finalResult.turns,
				status: finalResult.status,
				finishedAt: Date.now(),
				...(finalResult.answerText ? { answerText: finalResult.answerText } : {}),
				...(finalResult.error === undefined ? {} : { error: finalResult.error }),
			},
			BACKGROUND_CONTEXT,
		);
		admission?.close();
		settledResult = finalResult;
		return finalResult;
	})();

	// A detached handle may have no waiter. Its wait() still exposes the original storage error.
	void settlePromise.catch(() => undefined);

	if (recorded && parent)
		runtime.stream.publish({ type: "state_changed", conversationId: parent.id, namespace: SUBAGENT_STATE_NS });
	else await updateParentChildRecord(parent, admitted, context);
	admission?.close();

	const cancelChild = async (reason = "Cancelled", ctx: Context = BACKGROUND_CONTEXT): Promise<void> => {
		if (!settledResult) await cancelChildRequest(runtime, childConversation, admitted, reason, ctx);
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
			const submission = await awaitWithContext(submissionHandle.status(ctx), ctx);
			if (!submission.settlement) return "running";
			return (await awaitWithContext(settlePromise, ctx)).status;
		},
		async wait(ctx = BACKGROUND_CONTEXT): Promise<SubagentResult> {
			if (settledResult) return settledResult;
			try {
				return await raceWithAbort(settlePromise, ctx.abortSignal);
			} catch (error) {
				if (ctx.abortSignal?.aborted) await cancelChild("Parent aborted", BACKGROUND_CONTEXT);
				throw error;
			}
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
	for (const saved of state.children) {
		const record = localChildRecord(runtime.store, saved);
		if (record !== saved) refreshedByConversation.set(record.conversationId, record);
		if (record.status !== "running" || record.admissionPending) continue;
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
		// Once a submission is recorded, later turns of a reused chat cannot stand in for it.
		if (record.submissionId !== undefined && submission?.conversationId !== child.id) {
			refreshedByConversation.set(record.conversationId, {
				...record,
				status: "failed",
				finishedAt: Date.now(),
				error: "Child submission unavailable",
			});
			continue;
		}
		if (submission && !submission.settlement) {
			if (submission.runId !== undefined && record.runId === undefined) {
				refreshedByConversation.set(record.conversationId, { ...record, runId: submission.runId });
			}
			continue;
		}
		if (!submission) {
			const snapshot = await child.snapshot({ limit: 1 }, context);
			if (snapshot.activeRun) continue;
			if (
				record.runId === undefined &&
				record.submissionId === undefined &&
				record.parentRunId !== undefined &&
				!snapshot.entries.some((entry) => entry.conversationId === child.id) &&
				(await runtime.store.getActiveRun(parentConversation.id, context))?.runId === record.parentRunId
			)
				continue;
		}
		const outcome = settledOutcome(
			await readChildOutcome(
				child,
				record.id,
				parentConversation.id,
				record.role,
				record.depth,
				context,
				submission,
			),
			submission?.settlement,
		);
		refreshedByConversation.set(record.conversationId, {
			...record,
			...(submission?.runId === undefined ? {} : { runId: submission.runId }),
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
						const record = localChildRecord(runtime.store, item);
						const refreshed = refreshedByConversation.get(item.conversationId);
						if (
							record.status !== "running" ||
							record.admissionPending ||
							!refreshed ||
							refreshed.submissionId !== record.submissionId
						)
							return item;
						return refreshed;
					}),
				}),
				context,
			)
			.catch(() => {
				context.abortSignal?.throwIfAborted();
				// The child record remains authoritative. A later listing retries this cache update.
				return undefined;
			});
		if (merged) {
			const pending = pendingAdmissions.get(runtime.store);
			if (pending?.size) {
				for (const { conversationId, submissionId } of merged.children) {
					if (submissionId !== undefined && pending.get(conversationId)?.receipt?.submissionId === submissionId)
						pending.delete(conversationId);
				}
			}
			return merged.children;
		}
	}
	return state.children.map((item) =>
		item.status === "running" ? (refreshedByConversation.get(item.conversationId) ?? item) : item,
	);
}

export async function cancelChildRequest<T extends ToolRegistration>(
	runtime: AgentRuntime<T>,
	child: Conversation<T>,
	record: SubagentRecord,
	reason: string,
	context: Context,
): Promise<boolean> {
	const target = await childCancellationTarget(runtime.store, record, reason, context);
	if (target === "cancelled") return true;
	if (!target) return false;
	let runId = target.runId;
	if (target.submissionId !== undefined) {
		let current = await runtime.store.getSubmission(target.submissionId, context);
		if (!current || current.conversationId !== child.id || current.settlement) return false;
		if (current.status === "queued") {
			const handle = await runtime.submission(target.submissionId, context);
			if (!handle) return false;
			const status = await handle.abort(context);
			if (status !== "already_placed") return status === "aborted";
			current = await handle.status(context);
			if (current.settlement) return false;
		}
		if (runId !== undefined && runId !== current.runId) return false;
		runId = current.runId;
		if (runId === undefined) return false;
	}
	if (runId !== undefined && (await runtime.store.getActiveRun(child.id, context))?.runId !== runId) return false;
	await child.abort(runId === undefined ? reason : { runId, reason }, context);
	return true;
}

/** Request cancellation of active delegated work. */
export async function cancelSubagents<T extends ToolRegistration = ToolRegistration>(
	runtime: AgentRuntime<T>,
	parentConversation: Conversation,
	reason = "Parent conversation aborted",
	context: Context = BACKGROUND_CONTEXT,
): Promise<number> {
	return cancelSubagentsForRun(runtime, parentConversation, undefined, reason, context);
}

export async function cancelSubagentsForRun<T extends ToolRegistration>(
	runtime: AgentRuntime<T>,
	parentConversation: Conversation,
	parentRunId: string | undefined,
	reason: string,
	context: Context,
): Promise<number> {
	const state = await parentConversation.readState(SubagentContextState, undefined, context);
	const owned = state.children.filter(
		(child) =>
			child.owned !== false &&
			child.status === "running" &&
			(parentRunId === undefined || child.parentRunId === undefined || child.parentRunId === parentRunId),
	);
	return cancelChildRequests(runtime, owned, reason, context, "ignore");
}

export async function cancelChildRequests<T extends ToolRegistration>(
	runtime: AgentRuntime<T>,
	records: readonly SubagentRecord[],
	reason: string,
	context: Context,
	missing: "ignore" | "report",
): Promise<number> {
	let cancelled = 0;
	const errors: unknown[] = [];
	for (const childRecord of records) {
		try {
			const child = await runtime.openConversation(childRecord.conversationId, context);
			if (!child) {
				if (missing === "report") throw new Error(`Subagent "${childRecord.id}" is no longer available`);
				continue;
			}
			if (await cancelChildRequest(runtime, child, childRecord, reason, context)) cancelled++;
		} catch (error) {
			context.abortSignal?.throwIfAborted();
			errors.push(error);
		}
	}
	if (errors.length === 1) throw errors[0];
	if (errors.length) throw new AggregateError(errors, "Could not cancel all owned subagents");
	return cancelled;
}
