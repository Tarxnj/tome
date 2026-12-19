import { saveStreamProgress } from "../store/stream-checkpoints.ts";
import { nestedSubject } from "./nested-subject.ts";
import { resolveNestedTool } from "./resolve-nested-tool.ts";
import { raceWithAbort, randomUUID } from "@tome/core/host";
import {
	runtimeToolError,
	buildInterruptedToolResult,
	resolveOutputLimits,
	prepareToolResult,
} from "./tool-results.ts";
import type { ToolCall } from "@tome/ai";
import { validateToolArguments } from "@tome/ai/utils/tool-validation";
import { withAbortSignal, withoutAbortSignal, type Context } from "@tome/core/context";
import { copyJson, jsonEqual, type JsonValue, type JsonObject } from "@tome/core/json";
import { OutputBuffer, PROGRESS_BYTES_PER_SECOND, Progress, type BoundedOutput } from "@tome/core/output";
import type { ExecutionEnv } from "@tome/environments";

import { invalidPark, isToolPark, parkOrigins, type ParkCarrier } from "../agents/tool-suspension.ts";
import { AssistantEntry } from "../conversations/entries.ts";
import { readDefinedState, updateDefinedState, writeDefinedState } from "../conversations/state.ts";
import { errorMessage } from "../errors.ts";
import type { ActivityContext, ChildRunHandle, ChildRunOptions, EngineJsonValue, RunOutcome } from "@tome/core/engine";
import { isEngineInterruption } from "../execution/interruption.ts";

class ToolParkUnwindError extends Error {
	constructor(message = "Parent tool parked") {
		super(message);
		this.name = "ToolParkUnwindError";
	}
}
import {
	NESTED_TOOL_WORKFLOW,
	type NestedToolGate,
	type NestedToolGateResult,
	type NestedToolInput,
	type NestedToolOutput,
} from "../execution/workflow-steps.ts";
import type { ConversationId, EntryId } from "../conversations/record-ids.ts";
import type { ForkStatePolicy } from "../conversations/conversation-records.ts";
import type {
	NestedCallOptions,
	NestedToolCall,
	NestedToolExecutionResult,
	ToolDiagnostic,
	ToolExecutionApi,
	ToolExecutionResult,
	ToolHookCall,
	ToolPark,
	ToolRegistration,
	ToolWake,
} from "./tool-execution.ts";
import type { HookApi } from "../extensions/hooks.ts";
import { clearCommittedProgress, type ActivityHost } from "../runtime/activity-host.ts";
import { cancelNestedRuns, forgetNestedRun, recordNestedRun } from "./nested-runs.ts";

export function toolProgressKeyForStep(stepKey: string): string {
	return `tool:${stepKey}`;
}

async function cleanupFailedChildRun<R extends EngineJsonValue>(
	host: ActivityHost,
	conversationId: ConversationId,
	memoRunId: string,
	memoStepKey: string,
	childRunId: string,
	child: ChildRunHandle<R> | undefined,
	error: unknown,
	context: Context,
): Promise<void> {
	try {
		if (child) {
			await child.cancel(errorMessage(error));
			await host.engine?.waitForRun(childRunId);
		} else if (host.engine) {
			const status = await host.engine.cancelRun(childRunId, errorMessage(error));
			if (status !== "not_found") await host.engine.waitForRun(childRunId);
		}
		await forgetNestedRun(host, conversationId, memoRunId, memoStepKey, childRunId, withoutAbortSignal(context));
	} catch (cleanupError) {
		host.report(cleanupError, { kind: "run_error", runId: childRunId, conversationId }, withoutAbortSignal(context));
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
	rawArgs: unknown,
): { ok: true; args: JsonObject } | { ok: false; message: string } {
	try {
		const prepared = tool.prepareArguments ? tool.prepareArguments(copyJson(rawArgs)) : copyJson(rawArgs);
		const call: ToolCall = {
			type: "toolCall",
			id: "validate",
			name: tool.name,
			arguments: (prepared ?? {}) as JsonObject,
		};
		const validated = validateToolArguments(tool, call);
		return { ok: true, args: copyJson(validated) as JsonObject };
	} catch (error) {
		return { ok: false, message: errorMessage(error) };
	}
}

export async function runToolCancel(params: {
	readonly host: ActivityHost;
	readonly conversationId: ConversationId;
	readonly runId: string;
	readonly call: ToolCall;
	readonly tool: ToolRegistration;
	readonly args: JsonObject;
	readonly checkpoint?: JsonValue;
	readonly signal: AbortSignal;
	readonly context: Context;
}): Promise<void> {
	const { host, conversationId, runId, call, tool, args, checkpoint, signal, context } = params;
	if (!tool.cancel) return;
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
		await tool.cancel(copyJson(args) as JsonObject, cancelApi, context);
	} catch (error) {
		if (signal.aborted) throw error;
		host.report(error, { kind: "run_error", runId, conversationId }, context);
	}
}

type SingleInvocationParams = {
	readonly host: ActivityHost;
	readonly conversationId: ConversationId;
	readonly runId: string;
	readonly stepKey: string;
	readonly memoRunId?: string;
	readonly memoStepKey?: string;
	readonly legacyStepKeys?: readonly string[];
	readonly call: ToolHookCall;
	readonly tool: ToolRegistration;
	readonly args: JsonObject;
	readonly nested: boolean;
	readonly emitProgress: boolean;
	readonly progressCallId?: string;
	readonly checkpoint?: JsonValue;
	readonly wake?: ToolWake;
	readonly startChild?: ActivityContext["startChild"];
	readonly signal: AbortSignal;
	readonly context: Context;
};

type SingleInvocationOutcome =
	| {
			readonly result: ToolExecutionResult;
			readonly retained: BoundedOutput;
			readonly diagnostics: ToolDiagnostic[];
			readonly details?: JsonValue;
			readonly env: ExecutionEnv | undefined;
			readonly durationMs: number;
	  }
	| { readonly park: ToolPark };

export async function runNestedToolGate(params: {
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
				copyJson({ ...call, arguments: args }) as unknown as ToolHookCall,
				hookApi,
				context,
			);
			if (!decision) continue;
			if (decision.kind === "block") {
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
				if (decision.sleep.until === undefined && !decision.sleep.signals?.length) {
					return {
						kind: "blocked",
						result: runtimeToolError(
							"invalid_gate",
							"beforeTool sleep gate requires until or at least one signal",
						),
					};
				}
				return {
					kind: "sleep",
					args,
					gate: {
						index,
						sleep: decision.sleep,
						arguments: params.rawArguments ?? call.arguments,
						...(params.registryToken === undefined ? {} : { registryToken: params.registryToken }),
					},
				};
			}
			if (decision.arguments !== undefined) {
				const checked = validateAndPrepareArgs(tool, decision.arguments);
				if (!checked.ok) return { kind: "blocked", result: runtimeToolError("blocked", checked.message) };
				args = checked.args;
			}
		} catch (error) {
			if (signal.aborted) throw error;
			host.report(error, { kind: "extension_error", extension: ext.name, hook: "beforeTool" }, context);
			return {
				kind: "blocked",
				result: runtimeToolError("blocked", `beforeTool hook failed: ${errorMessage(error)}`),
			};
		}
	}
	return { kind: "allow", args };
}

export async function executeSingleInvocation(params: SingleInvocationParams): Promise<SingleInvocationOutcome> {
	const { host, conversationId, runId, call, tool, args, emitProgress, signal, context } = params;
	const memoStepKey = params.memoStepKey ?? params.stepKey;
	const memoRunId = params.memoRunId ?? runId;
	const readCallMemo = async <T>(prefix: string, key: string, ctx: Context): Promise<T | undefined> => {
		const scopeKey = `${prefix}-v2:${memoRunId}:${memoStepKey}:${key}`;
		const current = await host.store.getMemo<T>(scopeKey, ctx);
		if (current !== undefined) return current;
		for (const legacy of new Set([...(params.legacyStepKeys ?? []), params.stepKey, memoStepKey])) {
			const saved = await host.store.getMemo<T>(`${prefix}:${memoRunId}:${legacy}:${key}`, ctx);
			if (saved !== undefined) return host.store.putMemo(scopeKey, saved, { ifAbsent: true }, ctx);
		}
		return undefined;
	};
	const agent = await host.resolveAgent(conversationId, context);
	const env = await host.env({ conversationId, agent }, context);
	const diagnostics: ToolDiagnostic[] = [];
	let detailsValue: JsonValue | undefined;
	const limits = resolveOutputLimits(tool);
	const buffer = new OutputBuffer(limits);
	const settings = host.settings();
	const progressKey = toolProgressKeyForStep(params.stepKey);
	const persistEnabled = settings.progress.persist !== false && host.store.putProgress !== undefined;
	const persistContext = withoutAbortSignal(context);
	let ended = false;
	const persistToolProgress = async (snap: BoundedOutput): Promise<void> => {
		if (!persistEnabled || !host.store.putProgress) return;
		await saveStreamProgress(
			host.store,
			conversationId,
			runId,
			progressKey,
			{
				kind: "tool",
				stepKey: params.stepKey,
				callId: params.progressCallId ?? call.id,
				toolName: tool.name,
				output: snap.text,
				droppedBytes: snap.droppedBytes,
				droppedLines: snap.droppedLines,
				...(detailsValue === undefined ? {} : { details: copyJson(detailsValue) }),
				...(diagnostics.length ? { diagnostics: [...diagnostics] } : {}),
			},
			{ now: host.now() },
			persistContext,
		);
	};
	const progress = new Progress(
		async () => {
			if (ended) return 0;
			const snap = buffer.snapshot();
			if (emitProgress) {
				host.stream.publish({
					type: "tool_progress",
					conversationId,
					runId,
					callId: params.progressCallId ?? call.id,
					...(call.parent === undefined
						? {}
						: { parentRunId: call.parent.runId, parentCallId: call.parent.callId }),
					output: snap.text,
					droppedBytes: snap.droppedBytes,
					droppedLines: snap.droppedLines,
					...(detailsValue === undefined ? {} : { details: copyJson(detailsValue) }),
					...(diagnostics.length ? { diagnostics: [...diagnostics] } : {}),
				});
			}
			if (
				!ended &&
				persistEnabled &&
				(snap.text.length > 0 || detailsValue !== undefined || diagnostics.length > 0)
			) {
				await persistToolProgress(snap);
			}
			return new TextEncoder().encode(snap.text).byteLength;
		},
		(error) => {
			if (!signal.aborted) host.report(error, { kind: "run_error", runId, conversationId }, context);
		},
		settings.progress.outputIntervalMs,
	);

	let nestedCounter = 0;
	const execRoundMatch = /:exec:(\d+)$/.exec(params.stepKey);
	const execRoundIndex = execRoundMatch ? Number(execRoundMatch[1]) : 0;
	const origins = new Set<ToolPark<unknown>>();
	const childControllers = new Set<AbortController>();
	const childPromises: Promise<unknown>[] = [];
	const activeNested = new Map<string, string>();
	const nestedCalls = new Map<
		string,
		{
			readonly name: string;
			readonly namespace?: string;
			readonly args: JsonValue;
			readonly promise: Promise<NestedToolExecutionResult>;
		}
	>();
	const workflowCalls = new Map<
		string,
		{
			readonly workflow: string;
			readonly version: number | undefined;
			readonly input: JsonValue;
			readonly concurrencyKey: string | undefined;
			readonly promise: Promise<RunOutcome<EngineJsonValue>>;
		}
	>();

	const runNested = async (
		key: string,
		requestedName: string,
		nestedArgs: JsonObject,
		nestedCtx: Context,
		nestedOpts: NestedCallOptions | undefined,
		childSignal: AbortSignal,
	): Promise<NestedToolExecutionResult> => {
		const started = host.now();
		const memoKey = `nested-v2:${memoRunId}:${memoStepKey}:${key}`;
		let executionRunId = runId;
		const normalizedArgs = copyJson(nestedArgs, { omitUndefinedProperties: true }) as JsonObject;
		const namespace = nestedOpts?.namespace;
		const existing = await readCallMemo<{
			readonly name: string;
			readonly namespace?: string;
			readonly args: JsonValue;
			readonly result: NestedToolExecutionResult;
		}>("nested", key, nestedCtx);
		if (existing) {
			if (
				existing.name !== requestedName ||
				existing.namespace !== namespace ||
				!jsonEqual(existing.args, normalizedArgs)
			) {
				throw new Error(`Nested call key ${key} was already used for another tool or arguments`);
			}
			return copyJson(existing.result) as unknown as NestedToolExecutionResult;
		}
		type Started = {
			readonly name: string;
			readonly namespace?: string;
			readonly requestedName?: string;
			readonly args: JsonValue;
			readonly arguments: JsonObject;
			readonly replay: "safe" | "unsafe";
			readonly invocationId: string;
			readonly gate?: NestedToolGate;
		};
		const startedKey = `nested-started:${memoRunId}:${memoStepKey}:${key}`;
		let intent = await host.store.getMemo<Started>(startedKey, nestedCtx);
		if (
			intent &&
			((intent.requestedName ?? intent.name) !== requestedName ||
				intent.namespace !== namespace ||
				!jsonEqual(intent.args, normalizedArgs))
		) {
			throw new Error(`Nested call key ${key} was already used for another tool or arguments`);
		}
		if (intent && params.startChild) executionRunId = `${runId}:nested:${intent.invocationId}`;

		const resolved = await resolveNestedTool(
			host,
			conversationId,
			nestedCtx,
			requestedName,
			namespace,
			intent?.name,
			`nested-wait:${memoRunId}:${memoStepKey}:${key}`,
		);
		const { agent: currentAgent, token: gateRegistryToken, tool: nestedTool } = resolved;
		const nestedName = nestedTool?.name ?? intent?.name ?? requestedName;
		const nestedCall: ToolHookCall = {
			type: "toolCall",
			id: `${call.id}/${key}`,
			name: nestedName,
			arguments: normalizedArgs,
			parent: { runId, callId: call.id },
		};

		const finalizeAndMemo = async (
			nestedTool: ToolRegistration | undefined,
			rawResult: ToolExecutionResult,
			retained: BoundedOutput | undefined,
			reportedDiagnostics: readonly ToolDiagnostic[],
			reportedDetails: JsonValue | undefined,
			durationMs: number,
			startedEventEmitted: boolean,
		): Promise<NestedToolExecutionResult> => {
			const prepared = await prepareToolResult({
				host,
				conversationId,
				runId: executionRunId,
				signal: childSignal,
				env,
				call: nestedCall,
				tool: nestedTool,
				result: rawResult,
				...(retained ? { retained } : {}),
				...(reportedDiagnostics ? { reportedDiagnostics } : {}),
				...(reportedDetails === undefined ? {} : { reportedDetails }),
				nested: true,
				context: withAbortSignal(childSignal, nestedCtx),
			});
			const warnings = [...(prepared.diagnostics ?? [])];
			const subject =
				intent && nestedTool?.subject
					? await nestedSubject(host, nestedTool, executionRunId, intent, warnings, nestedCtx)
					: undefined;
			const nestedResult: NestedToolExecutionResult = {
				...prepared,
				...(subject === undefined ? {} : { subject }),
				...(nestedTool?.structuredOutputSchema ? { structured: true } : {}),
				callId: key,
				isError: prepared.isError === true,
				diagnostics: warnings,
				durationMs,
			};
			if (nestedResult.usage !== undefined) {
				await host.store.recordUsage(
					conversationId,
					"tools",
					nestedName,
					nestedResult.usage,
					{ idempotencyKey: `${memoKey}:usage` },
					nestedCtx,
				);
			}
			if (startedEventEmitted) {
				host.stream.publish({
					type: "tool_end",
					conversationId,
					runId: executionRunId,
					callId: key,
					name: nestedName,
					parentCallId: call.id,
					...(executionRunId === runId ? {} : { parentRunId: runId }),
					isError: nestedResult.isError,
				});
			}
			const committed = await host.store.putMemo(
				memoKey,
				{
					name: requestedName,
					...(namespace === undefined ? {} : { namespace }),
					args: normalizedArgs,
					result: copyJson(nestedResult, {
						omitUndefinedProperties: true,
					}) as unknown as NestedToolExecutionResult,
				},
				{ ifAbsent: true },
				nestedCtx,
			);
			return committed.result;
		};

		if (!nestedTool) {
			if (intent && params.startChild) {
				await cleanupFailedChildRun(
					host,
					conversationId,
					memoRunId,
					memoStepKey,
					executionRunId,
					undefined,
					new Error(`Tool ${nestedName} is no longer callable`),
					nestedCtx,
				);
			}
			return finalizeAndMemo(
				undefined,
				runtimeToolError(
					"tool_unavailable",
					resolved.connecting
						? `Tool group ${namespace} is still connecting`
						: `Tool ${namespace ? `${namespace}.` : ""}${nestedName} is not callable`,
				),
				undefined,
				[],
				undefined,
				host.now() - started,
				false,
			);
		}
		const handleInterruptedUnsafe = async (): Promise<NestedToolExecutionResult | undefined> => {
			const previous = params.startChild ? await host.engine?.getRun(executionRunId) : undefined;
			// A durable child owns its checkpoints and its per-step replay guard, including while parked.
			if (previous?.status === "completed" || previous?.status === "running") return undefined;
			if (previous && host.engine) {
				await host.engine.cancelRun(executionRunId, "Unsafe parent invocation was interrupted");
				await host.engine.waitForRun(executionRunId);
				await forgetNestedRun(host, conversationId, memoRunId, memoStepKey, executionRunId, nestedCtx);
			}
			const nestedProgressKey = toolProgressKeyForStep(params.startChild ? "exec:0" : `${params.stepKey}:${key}`);
			const interruptedResult = await buildInterruptedToolResult(
				host,
				conversationId,
				executionRunId,
				nestedProgressKey,
				nestedName,
				nestedCtx,
				{ retain: resolveOutputLimits(nestedTool).retain },
			);
			const memoized = await finalizeAndMemo(
				nestedTool,
				interruptedResult,
				undefined,
				[],
				undefined,
				host.now() - started,
				false,
			);
			await clearCommittedProgress(
				host,
				conversationId,
				executionRunId,
				nestedProgressKey,
				withoutAbortSignal(nestedCtx),
			);
			return memoized;
		};
		if (intent?.replay === "unsafe" && !intent.gate) {
			const interrupted = await handleInterruptedUnsafe();
			if (interrupted !== undefined) return interrupted;
		} else if (intent && params.startChild) {
			const prevRun = await host.engine?.getRun(executionRunId);
			if (prevRun?.status === "cancelled") {
				if (
					intent.replay === "unsafe" &&
					(await host.store.getMemo(`nested-exec-started:${executionRunId}:exec:0`, nestedCtx)) !== undefined
				) {
					const interrupted = await handleInterruptedUnsafe();
					if (interrupted !== undefined) return interrupted;
				}
				const nextInvocationId = randomUUID();
				intent = await host.store.putMemo<Started>(
					startedKey,
					{ ...intent, invocationId: nextInvocationId },
					undefined,
					nestedCtx,
				);
				executionRunId = `${runId}:nested:${intent.invocationId}`;
			}
		}
		const checked = validateAndPrepareArgs(nestedTool, normalizedArgs);
		if (!checked.ok) {
			return finalizeAndMemo(
				nestedTool,
				runtimeToolError("invalid_arguments", checked.message),
				undefined,
				[],
				undefined,
				host.now() - started,
				false,
			);
		}

		let finalArgs = intent?.arguments ?? checked.args;
		let pendingGate = intent?.gate;
		if (!intent) {
			const gate = await runNestedToolGate({
				host,
				agent: currentAgent,
				tool: nestedTool,
				call: { ...nestedCall, arguments: finalArgs },
				rawArguments: normalizedArgs,
				hookApi: host.makeHookApi(conversationId, runId, childSignal, env),
				context: withAbortSignal(childSignal, nestedCtx),
				signal: childSignal,
				...(gateRegistryToken === undefined ? {} : { registryToken: gateRegistryToken }),
			});
			if (gate.kind === "blocked" || (gate.kind === "sleep" && !params.startChild)) {
				return finalizeAndMemo(
					nestedTool,
					gate.kind === "blocked"
						? gate.result
						: runtimeToolError(
								"invalid_gate",
								"Nested beforeTool sleep requires engine activity.startChild support",
							),
					undefined,
					[],
					undefined,
					host.now() - started,
					false,
				);
			}
			finalArgs = gate.args;
			if (gate.kind === "sleep") pendingGate = gate.gate;
		}

		childSignal.throwIfAborted();
		if (!intent) {
			const invocationId = randomUUID();
			intent = await host.store.putMemo<Started>(
				startedKey,
				{
					name: nestedName,
					...(namespace === undefined ? {} : { namespace, requestedName }),
					args: normalizedArgs,
					arguments: finalArgs,
					replay: nestedTool.replay ?? "unsafe",
					invocationId,
					...(pendingGate === undefined ? {} : { gate: pendingGate }),
				},
				{ ifAbsent: true },
				nestedCtx,
			);
			if (
				intent.name !== nestedName ||
				(intent.requestedName ?? intent.name) !== requestedName ||
				intent.namespace !== namespace ||
				!jsonEqual(intent.args, normalizedArgs)
			) {
				throw new Error(`Nested call key ${key} was already used for another tool or arguments`);
			}
			if (params.startChild) executionRunId = `${runId}:nested:${intent.invocationId}`;
			if (intent.invocationId !== invocationId && intent.replay === "unsafe" && !intent.gate) {
				const interrupted = await handleInterruptedUnsafe();
				if (interrupted !== undefined) return interrupted;
			}
			finalArgs = intent.arguments;
			pendingGate = intent.gate;
		}
		childSignal.throwIfAborted();
		const nestedMemoStepKey = `${memoStepKey}/${encodeURIComponent(key)}`;
		const legacyNestedStepKeys = [...new Set([params.stepKey, ...(params.legacyStepKeys ?? []), memoStepKey])].map(
			(step) => `${step}:${key}`,
		);
		host.stream.publish({
			type: "tool_start",
			conversationId,
			runId: executionRunId,
			callId: key,
			name: nestedName,
			parentCallId: call.id,
			...(executionRunId === runId ? {} : { parentRunId: runId }),
		});
		if (params.startChild) {
			await recordNestedRun(host, conversationId, memoRunId, memoStepKey, executionRunId, nestedCtx);
			let child: ChildRunHandle<EngineJsonValue> | undefined;
			try {
				child = await params.startChild<NestedToolInput, EngineJsonValue>(`nested:${intent.invocationId}`, {
					runId: executionRunId,
					workflow: NESTED_TOOL_WORKFLOW,
					parentClosePolicy: "cancel",
					input: {
						conversationId,
						memoRunId,
						memoStepKey: nestedMemoStepKey,
						legacyStepKeys: legacyNestedStepKeys,
						...(pendingGate === undefined ? {} : { gate: pendingGate }),
						call: { ...nestedCall, arguments: finalArgs },
						emitProgress: nestedOpts?.progress !== false,
						progressCallId: key,
					},
				});
				if (child.handoff) activeNested.set(key, executionRunId);
				const result = await raceWithAbort(child.result(), childSignal);
				childSignal.throwIfAborted();
				await forgetNestedRun(host, conversationId, memoRunId, memoStepKey, executionRunId, nestedCtx);
				if (result.status !== "completed") {
					return finalizeAndMemo(
						nestedTool,
						runtimeToolError(
							result.status === "failed" ? "tool_error" : "aborted",
							result.status === "failed" ? result.error.message : (result.reason ?? "Nested tool was cancelled"),
						),
						undefined,
						[],
						undefined,
						host.now() - started,
						true,
					);
				}
				const value = result.value as unknown as NestedToolOutput;
				return finalizeAndMemo(
					nestedTool,
					value.result,
					value.retained,
					value.diagnostics,
					value.details,
					host.now() - started,
					true,
				);
			} catch (error) {
				if (childSignal.reason instanceof ToolParkUnwindError) child?.handoff?.();
				if (
					!isEngineInterruption(error) &&
					!isEngineInterruption(childSignal.reason) &&
					!(error instanceof ToolParkUnwindError) &&
					!(childSignal.reason instanceof ToolParkUnwindError)
				) {
					await cleanupFailedChildRun(
						host,
						conversationId,
						memoRunId,
						memoStepKey,
						executionRunId,
						child,
						error,
						nestedCtx,
					);
				}
				throw error;
			}
		}
		const outcome = await executeSingleInvocation({
			host,
			conversationId,
			runId,
			memoRunId,
			stepKey: `${params.stepKey}:${key}`,
			memoStepKey: nestedMemoStepKey,
			legacyStepKeys: legacyNestedStepKeys,
			call: { ...nestedCall, arguments: finalArgs },
			tool: nestedTool,
			args: nestedTool.subject ? (copyJson(finalArgs) as JsonObject) : finalArgs,
			nested: true,
			emitProgress: nestedOpts?.progress !== false,
			progressCallId: key,
			signal: childSignal,
			context: withAbortSignal(childSignal, nestedCtx),
		});
		childSignal.throwIfAborted();
		if ("park" in outcome) {
			return finalizeAndMemo(
				nestedTool,
				runtimeToolError("invalid_park", "Nested tool calls cannot return a ToolPark"),
				undefined,
				[],
				undefined,
				host.now() - started,
				true,
			);
		}
		return finalizeAndMemo(
			nestedTool,
			outcome.result,
			outcome.retained,
			outcome.diagnostics,
			outcome.details,
			outcome.durationMs,
			true,
		);
	};

	const executeTool = (async (
		nestedName: string,
		nestedArgs: JsonObject,
		nestedCtx: Context,
		nestedOpts?: NestedCallOptions & { readonly wait?: boolean },
	): Promise<NestedToolExecutionResult | NestedToolCall> => {
		if (ended) throw new Error(`Tool call ${call.id} has settled`);
		signal.throwIfAborted();
		const seq = ++nestedCounter;
		const key = nestedOpts?.key ?? (execRoundIndex > 0 ? `r${execRoundIndex}:nested-${seq}` : `nested-${seq}`);
		nestedCtx.abortSignal?.throwIfAborted();
		const normalizedArgs = copyJson(nestedArgs, { omitUndefinedProperties: true });
		const running = nestedCalls.get(key);
		if (running) {
			if (
				running.name !== nestedName ||
				running.namespace !== nestedOpts?.namespace ||
				!jsonEqual(running.args, normalizedArgs)
			) {
				throw new Error(`Nested call key ${key} was already used for another tool or arguments`);
			}
			return nestedOpts?.wait === false
				? { callId: key, result: (waitCtx?: Context) => raceWithAbort(running.promise, waitCtx?.abortSignal) }
				: raceWithAbort(running.promise, nestedCtx.abortSignal);
		}
		const childController = new AbortController();
		const onParentAbort = () => childController.abort(signal.reason);
		signal.addEventListener("abort", onParentAbort, { once: true });
		childControllers.add(childController);

		const childContext = withAbortSignal(childController.signal, withoutAbortSignal(nestedCtx));
		const promise = runNested(key, nestedName, nestedArgs, childContext, nestedOpts, childController.signal).finally(
			() => {
				activeNested.delete(key);
				childControllers.delete(childController);
				signal.removeEventListener("abort", onParentAbort);
			},
		);
		promise.catch(() => {});
		nestedCalls.set(key, {
			name: nestedName,
			...(nestedOpts?.namespace === undefined ? {} : { namespace: nestedOpts.namespace }),
			args: normalizedArgs,
			promise,
		});
		childPromises.push(promise);

		if (nestedOpts?.wait === false) {
			return {
				callId: key,
				result: (waitCtx?: Context) => raceWithAbort(promise, waitCtx?.abortSignal),
			};
		}
		return raceWithAbort(promise, nestedCtx.abortSignal);
	}) as ToolExecutionApi["executeTool"];

	const { startChild } = params;
	const runWorkflow = startChild
		? <I extends EngineJsonValue, R extends EngineJsonValue = EngineJsonValue>(
				key: string,
				options: Pick<ChildRunOptions<I>, "workflow" | "version" | "input" | "concurrencyKey">,
			): Promise<RunOutcome<R>> => {
				if (ended) return Promise.reject(new Error(`Tool call ${call.id} has settled`));
				if (signal.aborted) return Promise.reject(signal.reason ?? new Error("Aborted"));
				let normalizedInput: JsonValue;
				try {
					normalizedInput = copyJson(options.input, { omitUndefinedProperties: true });
				} catch (error) {
					return Promise.reject(error);
				}
				const existingCall = workflowCalls.get(key);
				if (existingCall) {
					if (
						existingCall.workflow !== options.workflow ||
						existingCall.version !== options.version ||
						existingCall.concurrencyKey !== options.concurrencyKey ||
						!jsonEqual(existingCall.input, normalizedInput)
					) {
						return Promise.reject(
							new Error(`Workflow call key ${key} was already used for another workflow or input`),
						);
					}
					return existingCall.promise as Promise<RunOutcome<R>>;
				}
				const childController = new AbortController();
				const onParentAbort = () => childController.abort(signal.reason);
				signal.addEventListener("abort", onParentAbort, { once: true });
				childControllers.add(childController);

				const childSignal = childController.signal;
				const childCtx = withAbortSignal(childSignal, withoutAbortSignal(context));
				const childRunId = `tool:${JSON.stringify([memoRunId, memoStepKey, params.stepKey, key])}`;
				const childKey = `tool-workflow:${JSON.stringify([memoStepKey, params.stepKey, key])}`;

				const run = (async (): Promise<RunOutcome<R>> => {
					await recordNestedRun(host, conversationId, memoRunId, memoStepKey, childRunId, childCtx);
					let child: ChildRunHandle<R> | undefined;
					try {
						child = await startChild<I, R>(childKey, {
							...options,
							runId: childRunId,
							parentClosePolicy: "cancel",
						});
						const outcome = await raceWithAbort(child.result(), childSignal);
						childSignal.throwIfAborted();
						await forgetNestedRun(host, conversationId, memoRunId, memoStepKey, childRunId, childCtx);
						return outcome;
					} catch (error) {
						if (
							!isEngineInterruption(error) &&
							!isEngineInterruption(childSignal.reason) &&
							!(error instanceof ToolParkUnwindError) &&
							!(childSignal.reason instanceof ToolParkUnwindError)
						) {
							await cleanupFailedChildRun(
								host,
								conversationId,
								memoRunId,
								memoStepKey,
								childRunId,
								child,
								error,
								context,
							);
						}
						throw error;
					}
				})().finally(() => {
					childControllers.delete(childController);
					signal.removeEventListener("abort", onParentAbort);
				});
				run.catch(() => {});
				workflowCalls.set(key, {
					workflow: options.workflow,
					version: options.version,
					input: normalizedInput,
					concurrencyKey: options.concurrencyKey,
					promise: run,
				});
				childPromises.push(run);
				return run;
			}
		: undefined;

	const api: ToolExecutionApi & ParkCarrier = {
		[parkOrigins]: origins,
		...(params.startChild && host.engine?.taskTreeSource
			? {
					async suspendedNestedRunIds(keys: readonly string[]) {
						const ids = keys.flatMap((key) => activeNested.get(key) ?? []);
						if (!ids.length || ids.length !== keys.length) return;
						const source = host.engine?.taskTreeSource?.(runId);
						if (!source) return;
						const { value } = await source.read(context);
						const waiting = new Set(
							value.nodes
								.filter(
									(node) =>
										node.status === "suspended" ||
										node.blocked.some(
											(reason) =>
												reason.kind === "sleep" || reason.kind === "signal" || reason.kind === "children",
										),
								)
								.map((node) => node.runId),
						);
						return keys.every((key, i) => {
							const id = ids[i];
							return id !== undefined && waiting.has(id) && id === activeNested.get(key);
						})
							? ids
							: undefined;
					},
				}
			: {}),
		conversationId,
		runId,
		callId: call.id,
		signal,
		get models() {
			return host.models();
		},
		get registry() {
			return host.registry.snapshot();
		},
		env,
		outputWindow:
			limits.retain === "tail"
				? {
						maxBytes: limits.maxBytes,
						maxLines: limits.maxLines,
						minIntervalMs: host.settings().progress.outputIntervalMs,
						bytesPerSecond: PROGRESS_BYTES_PER_SECOND,
					}
				: undefined,
		...(params.checkpoint === undefined ? {} : { checkpoint: copyJson(params.checkpoint) }),
		...(params.wake === undefined ? {} : { wake: copyJson(params.wake) as unknown as ToolWake }),
		agent: (c?: Context) => host.resolveAgent(conversationId, c ?? context),
		now: () => host.now(),
		entry: (id, c) => host.store.getEntry(conversationId, id, c ?? context),
		entries: (query = {}, limit = 100, cursor, c) =>
			host.store.scanEntries({ ...query, conversationId }, limit, cursor, c ?? context),
		...(runWorkflow === undefined ? {} : { runWorkflow }),
		output(chunk, skipped) {
			if (ended) throw new Error(`Tool call ${call.id} has settled`);
			if (buffer.push(chunk, skipped)) progress.mark();
		},
		retainedOutput() {
			if (ended) throw new Error(`Tool call ${call.id} has settled`);
			const snap = buffer.snapshot();
			return {
				text: snap.text,
				truncated: snap.droppedBytes > 0 || snap.droppedLines > 0,
				droppedBytes: snap.droppedBytes,
				droppedLines: snap.droppedLines,
			};
		},
		diagnostic(diag) {
			if (ended) throw new Error(`Tool call ${call.id} has settled`);
			diagnostics.push(copyJson(diag, { omitUndefinedProperties: true }) as ToolDiagnostic);
			progress.mark();
		},
		details(value) {
			if (ended) throw new Error(`Tool call ${call.id} has settled`);
			detailsValue = copyJson(value, { omitUndefinedProperties: true });
			progress.mark();
		},
		getState: <T = JsonValue>(namespace: string, c?: Context) =>
			host.store.getState<T>(conversationId, namespace, undefined, c ?? context),
		putState: <T = JsonValue>(
			namespace: string,
			value: T,
			putOpts?: { readonly forkPolicy?: ForkStatePolicy },
			c?: Context,
		) => host.store.putState(conversationId, namespace, value, putOpts, c ?? context),
		readState: (state, c) => readDefinedState(host.store, conversationId, state, undefined, c ?? context),
		writeState: (state, value, c) => writeDefinedState(host.store, conversationId, state, value, c ?? context),
		updateState: (state, updater, c) => updateDefinedState(host.store, conversationId, state, updater, c ?? context),
		getMemo: <T = JsonValue>(key: string, c?: Context) => readCallMemo<T>("tool-memo", key, c ?? context),
		putMemo: async <T = JsonValue>(
			key: string,
			value: T,
			memoOpts?: { readonly ifAbsent?: boolean },
			c?: Context,
		) => {
			if (memoOpts?.ifAbsent) await readCallMemo<T>("tool-memo", key, c ?? context);
			return host.store.putMemo<T>(`tool-memo-v2:${memoRunId}:${memoStepKey}:${key}`, value, memoOpts, c ?? context);
		},
		updateStateWithMemo: async (namespace, updater, memo, options, c) => {
			if (!host.store.updateStateWithMemo) {
				throw new Error("ConversationStore does not support atomic state and memo updates");
			}
			await readCallMemo("tool-memo", memo.key, c ?? context);
			return host.store.updateStateWithMemo(
				conversationId,
				namespace,
				updater,
				{ scopeKey: `tool-memo-v2:${memoRunId}:${memoStepKey}:${memo.key}`, value: memo.value },
				options,
				c ?? context,
			);
		},
		executeTool,
	};

	const snapshotRetained = (): BoundedOutput => {
		buffer.end();
		return buffer.snapshot();
	};
	const startedAt = performance.now();
	let interruption: Error | undefined;
	let parked = false;
	try {
		const raw = await tool.execute(copyJson(args) as JsonObject, api, withAbortSignal(signal, context));
		const durationMs = Math.round(performance.now() - startedAt);
		if (raw && isToolPark(raw)) {
			const problem = invalidPark(tool, raw, api);
			if (problem !== undefined) {
				return {
					result: runtimeToolError("invalid_park", `Tool ${tool.name} returned an invalid park: ${problem}`),
					retained: snapshotRetained(),
					diagnostics,
					...(detailsValue === undefined ? {} : { details: detailsValue }),
					env,
					durationMs,
				};
			}
			const { checkpoint, ...wait } = raw;
			const park = checkpoint === undefined ? wait : { ...wait, checkpoint: copyJson(checkpoint) };
			parked = true;
			return { park };
		}
		const result: ToolExecutionResult = raw ? (raw as ToolExecutionResult) : {};
		return {
			result,
			retained: snapshotRetained(),
			diagnostics,
			...(detailsValue === undefined ? {} : { details: detailsValue }),
			env,
			durationMs,
		};
	} catch (error) {
		if (isEngineInterruption(error)) {
			interruption = error;
			throw error;
		}
		if (signal.aborted) throw error;
		return {
			result: {
				isError: true,
				diagnostics: [{ severity: "error", code: "tool_error", message: errorMessage(error) }],
			},
			retained: snapshotRetained(),
			diagnostics,
			...(detailsValue === undefined ? {} : { details: detailsValue }),
			env,
			durationMs: Math.round(performance.now() - startedAt),
		};
	} finally {
		ended = true;
		const unwindReason = parked
			? new ToolParkUnwindError(`Parent tool call ${call.id} parked`)
			: (interruption ?? signal.reason ?? new Error(`Parent tool call ${call.id} finished`));
		for (const ctrl of childControllers) ctrl.abort(unwindReason);
		try {
			if (childPromises.length > 0) await Promise.allSettled(childPromises);
			if (!parked && !interruption && !isEngineInterruption(signal.reason)) {
				try {
					await cancelNestedRuns(host, conversationId, memoRunId, memoStepKey, withoutAbortSignal(context));
				} catch (cancelError) {
					host.report(cancelError, { kind: "run_error", runId, conversationId }, context);
				}
			}
		} finally {
			buffer.end();
			await progress.stop();
			if (persistEnabled) {
				const interrupted = interruption || signal.aborted;
				try {
					if (interrupted) {
						const snap = buffer.snapshot();
						if (snap.text.length > 0 || detailsValue !== undefined || diagnostics.length > 0) {
							await persistToolProgress(snap);
						}
					} else {
						await host.store.deleteProgress?.(conversationId, runId, progressKey, persistContext);
					}
				} catch (error) {
					host.report(
						error,
						{ kind: "host_error", callback: interrupted ? "store.putProgress" : "store.deleteProgress" },
						persistContext,
					);
				}
			}
		}
	}
}
