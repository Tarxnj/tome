import { isEngineInterruption } from "../execution/interruption.ts";
import { readToolSleep } from "../agents/tool-suspension.ts";
import { runtimeToolError } from "./tool-results.ts";
import type { ToolCall } from "@tome/ai";
import { validateToolArguments } from "@tome/ai/utils/tool-validation";
import { withoutAbortSignal, type Context } from "@tome/spine/context";
import { copyJson, isRecord, jsonEqual, type JsonValue, type JsonObject } from "@tome/spine/json";
import type { BoundedOutput } from "@tome/spine/output";
import type { ExecutionEnv } from "@tome/environments";
import { AssistantEntry } from "../conversations/entries.ts";
import { readDefinedState, updateDefinedState, writeDefinedState } from "../conversations/state.ts";
import { errorMessage } from "../errors.ts";
import type { ActivityContext, ChildRunHandle, EngineJsonValue } from "@tome/core/engine";
import {
	PENDING_GATES_STATE,
	type PendingGate,
	type NestedToolGateResult,
	type ToolWakePayload,
} from "../execution/workflow-steps.ts";
import {
	conversationId as parseConversationId,
	type ConversationId,
	type EntryId,
} from "../conversations/record-ids.ts";
import type {
	ToolDiagnostic,
	ToolExecutionApi,
	ToolExecutionResult,
	ToolHookCall,
	ToolPark,
	ToolRegistration,
} from "./tool-execution.ts";
import type { HookApi } from "../extensions/hooks.ts";
import { clearCommittedProgress, type ActivityHost } from "../runtime/activity-host.ts";
import { forgetNestedRun } from "./nested-runs.ts";
import { copyArguments } from "./tool-input.ts";
export class ToolParkUnwindError extends Error {
	constructor(message = "Parent tool parked") {
		super(message);
		this.name = "ToolParkUnwindError";
	}
}
export function toolProgressKeyForStep(stepKey: string): string {
	return `tool:${stepKey}`;
}

export function runToolStep<T>(
	host: ActivityHost,
	name: "tool.exec" | "tool.nestedExec",
	activity: ActivityContext,
	id: number,
	run: (context: Context, conversationId: ConversationId) => Promise<T>,
): Promise<T> {
	return host.withStepSpan(name, activity, async (context) => {
		const conversationId = parseConversationId(id);
		const result = await run(context, conversationId);
		// A worker can still stop in afterTool or while saving a park. Keep its draft until the step commits.
		if (host.settings().progress.persist !== false && host.store.putProgress)
			await clearCommittedProgress(
				host,
				conversationId,
				activity.runId,
				toolProgressKeyForStep(activity.stepKey),
				withoutAbortSignal(context),
			);
		return result;
	});
}

export async function cleanupFailedChildRun<R extends EngineJsonValue>(
	host: ActivityHost,
	conversationId: ConversationId,
	memoRunId: string,
	memoStepKey: string,
	childRunId: string,
	child: ChildRunHandle<R> | undefined,
	error: unknown,
	context: Context,
): Promise<boolean> {
	try {
		if (child) {
			await child.cancel(errorMessage(error));
			await host.engine?.waitForRun(childRunId);
		} else if (host.engine) {
			const status = await host.engine.cancelRun(childRunId, errorMessage(error));
			if (status !== "not_found") await host.engine.waitForRun(childRunId);
		}
		await forgetNestedRun(host, conversationId, memoRunId, memoStepKey, childRunId, withoutAbortSignal(context));
		return true;
	} catch (cleanupError) {
		host.report(cleanupError, { kind: "run_error", runId: childRunId, conversationId }, withoutAbortSignal(context));
		return false;
	}
}

export async function findToolCall(
	host: ActivityHost,
	conversationId: ConversationId,
	assistantEntryId: EntryId,
	callId: string,
	context: Context,
): Promise<ToolCall> {
	const entry = await host.store.getEntry(conversationId, assistantEntryId, context);
	if (!AssistantEntry.is(entry)) {
		throw new Error(`Assistant entry ${assistantEntryId} not found in conversation ${conversationId}`);
	}
	const found = entry.model
		?.flatMap((m) => (m.role === "assistant" ? m.content.filter((c): c is ToolCall => c.type === "toolCall") : []))
		.find((c) => c.id === callId);
	if (!found) throw new Error(`Assistant entry ${assistantEntryId} has no tool call ${callId}`);
	return found;
}

export function validateAndPrepareArgs(
	tool: ToolRegistration,
	call: ToolCall,
	source: "raw" | "approved" = "raw",
): { ok: true; args: JsonObject } | { ok: false; message: string } {
	try {
		const prepared =
			source === "raw" && !call.argumentsError && tool.prepareArguments
				? tool.prepareArguments(copyJson(call.arguments))
				: call.arguments;
		const validated = validateToolArguments(tool, { ...call, arguments: copyArguments(prepared ?? {}) });
		if (source === "approved" && !jsonEqual(validated, call.arguments))
			return { ok: false, message: `Tool ${tool.name} would change the approved arguments` };
		return { ok: true, args: copyArguments(validated) };
	} catch (error) {
		return { ok: false, message: errorMessage(error) };
	}
}

export async function clearPendingGates(
	host: ActivityHost,
	id: ConversationId,
	runId: string,
	context: Context,
	callId?: string,
): Promise<void> {
	if (!host.wakeGate) return;
	await host.store.updateState<PendingGate[]>(
		id,
		PENDING_GATES_STATE,
		(current) => {
			const remaining = current?.filter(
				(gate) => gate.runId !== runId || (callId !== undefined && gate.callId !== callId),
			);
			return remaining?.length === current?.length ? undefined : remaining;
		},
		{ forkPolicy: "initial" },
		context,
	);
}

export async function runToolCancel(params: {
	readonly host: ActivityHost;
	readonly conversationId: ConversationId;
	readonly activity: ActivityContext;
	readonly call: ToolCall;
	readonly tool: ToolRegistration;
	readonly args: JsonObject;
	readonly checkpoint?: EngineJsonValue;
	readonly context: Context;
}): Promise<void> {
	const { host, conversationId, activity, call, tool, args, checkpoint, context } = params;
	if (!tool.cancel) return;
	const { runId, signal, stepKey } = activity;
	const key = `tool-cancelled:${runId}:${stepKey}`;
	if ((await host.store.getMemo(key, context)) === true) return;
	// Wake recovery may have released the parked resource before a subsequent abort.
	const execution = stepKey.replace(/(^|:)cancel:(\d+)$/, "$1exec:$2");
	if (execution !== stepKey && (await host.store.getMemo(`tool-cancelled:${runId}:${execution}`, context)) === true)
		return;
	const agent = await host.resolveAgent(conversationId, context);
	const env = await host.env({ conversationId, agent }, context);
	const refuse = async (): Promise<never> => {
		throw new Error("Cannot invoke nested tools inside cancel()");
	};
	const cancelApi: ToolExecutionApi = {
		conversationId,
		runId,
		callId: call.id,
		signal,
		models: host.models(),
		registry: host.registry.snapshot(),
		env,
		outputWindow: undefined,
		...(checkpoint === undefined ? {} : { checkpoint: copyJson(checkpoint) }),
		agent: (c?: Context) => host.resolveAgent(conversationId, c ?? context),
		now: () => host.now(),
		entry: (id, c) => host.store.getEntry(conversationId, id, c ?? context),
		entries: (query = {}, limit = 100, cursor, c) =>
			host.store.scanEntries({ ...query, conversationId }, limit, cursor, c ?? context),
		output() {},
		retainedOutput: () => ({ text: "", truncated: false, droppedBytes: 0, droppedLines: 0 }),
		diagnostic() {},
		details() {},
		getState: (ns, c) => host.store.getState(conversationId, ns, undefined, c ?? context),
		putState: (ns, val, opts, c) => host.store.putState(conversationId, ns, val, opts, c ?? context),
		readState: (state, c) => readDefinedState(host.store, conversationId, state, undefined, c ?? context),
		writeState: (state, value, c) => writeDefinedState(host.store, conversationId, state, value, c ?? context),
		updateState: (state, updater, c) => updateDefinedState(host.store, conversationId, state, updater, c ?? context),
		getMemo: async () => undefined,
		putMemo: async () => {
			throw new Error("Cannot write tool memos inside cancel()");
		},
		updateStateWithMemo: async () => {
			throw new Error("Cannot write tool memos inside cancel()");
		},
		executeTool: refuse,
	};
	try {
		await tool.cancel(copyArguments(args), cancelApi, context);
	} catch (error) {
		if (signal.aborted || isEngineInterruption(error)) throw error;
		host.report(error, { kind: "run_error", runId, conversationId }, context);
	}
	await host.store.putMemo(key, true, { ifAbsent: true }, context);
}

export type SingleInvocationParams = {
	readonly host: ActivityHost;
	readonly conversationId: ConversationId;
	readonly runId: string;
	readonly stepKey: string;
	readonly memoRunId?: string;
	readonly memoStepKey?: string;
	readonly legacyStepKeys?: readonly string[];
	readonly legacyNestedKeys?: true;
	readonly call: ToolHookCall;
	readonly tool: ToolRegistration;
	readonly args: JsonObject;
	readonly nested: boolean;
	readonly emitProgress: boolean;
	readonly progressCallId?: string;
	readonly checkpoint?: EngineJsonValue;
	readonly wake?: ToolWakePayload;
	readonly startChild?: ActivityContext["startChild"];
	readonly signal: AbortSignal;
	readonly context: Context;
};

export type SingleInvocationOutcome =
	| {
			readonly result: ToolExecutionResult;
			readonly retained: BoundedOutput;
			readonly diagnostics: ToolDiagnostic[];
			readonly details?: JsonValue;
			readonly env: ExecutionEnv | undefined;
			readonly durationMs: number;
	  }
	| { readonly park: ToolPark };

export async function runToolGate(params: {
	readonly host: ActivityHost;
	readonly agent: Awaited<ReturnType<ActivityHost["resolveAgent"]>>;
	readonly tool: ToolRegistration;
	readonly call: ToolHookCall & { readonly arguments: JsonObject };
	readonly hookApi: HookApi;
	readonly context: Context;
	readonly signal: AbortSignal;
	readonly startIndex?: number;
	readonly rawArguments?: JsonObject;
	readonly registryToken?: string;
}): Promise<NestedToolGateResult> {
	const { host, agent, tool, call, hookApi, context, signal } = params;
	let args = call.arguments;
	for (let index = params.startIndex ?? 0; index < agent.extensions.length; index++) {
		const ext = agent.extensions[index];
		if (!ext) throw new Error("Missing tool extension.");
		const before = ext.hooks?.beforeTool;
		if (!before) continue;
		try {
			const decision = await before(
				{ ...call, ...(call.parent ? { parent: { ...call.parent } } : {}), arguments: copyArguments(args) },
				hookApi,
				context,
			);
			if (decision === undefined) continue;
			if (!decision || (decision.kind !== "block" && decision.kind !== "allow" && decision.kind !== "sleep"))
				throw new TypeError("Invalid beforeTool decision");
			if (decision.kind === "block") {
				if (
					typeof decision.reason !== "string" ||
					(decision.isError !== undefined && typeof decision.isError !== "boolean")
				)
					throw new TypeError("Invalid beforeTool block");
				const isError = decision.isError !== false;
				return {
					kind: "blocked",
					result: {
						output: [],
						isError,
						diagnostics: [{ severity: isError ? "error" : "info", code: "blocked", message: decision.reason }],
					},
				};
			}
			if (decision.kind === "sleep") {
				const sleep = readToolSleep(decision.sleep);
				if (typeof sleep === "string")
					return { kind: "blocked", result: runtimeToolError("invalid_gate", `beforeTool sleep gate ${sleep}`) };
				return {
					kind: "sleep",
					args,
					gate: {
						index,
						sleep,
						arguments: params.rawArguments ?? call.arguments,
						...(params.registryToken === undefined ? {} : { registryToken: params.registryToken }),
					},
				};
			}
			if (decision.arguments !== undefined) {
				if (!isRecord(decision.arguments)) throw new TypeError("Invalid beforeTool arguments");
				const checked = validateAndPrepareArgs(tool, { ...call, arguments: decision.arguments });
				if (!checked.ok)
					return {
						kind: "blocked",
						result: runtimeToolError(call.parent ? "blocked" : "invalid_arguments", checked.message),
					};
				args = checked.args;
			}
		} catch (error) {
			if (signal.aborted || isEngineInterruption(error)) throw error;
			host.report(error, { kind: "extension_error", extension: ext.name, hook: "beforeTool" }, context);
			return {
				kind: "blocked",
				result: runtimeToolError(
					call.parent ? "blocked" : "hook_error",
					`beforeTool hook failed: ${errorMessage(error)}`,
				),
			};
		}
	}
	return { kind: "allow", args };
}
