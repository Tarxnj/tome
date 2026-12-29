import { toolStepStarted } from "./tool-step-claims.ts";
import { CALL_IDENTITY, callMemoKey, needsCallIdentity, toolMemoKey } from "./tool-input.ts";
import { NestedCallConflict } from "../errors.ts";
import { nestedSubject } from "./nested-subject.ts";
import { resolveNestedTool } from "./resolve-nested-tool.ts";
import { raceWithAbort, randomUUID } from "@tome/kit/platform";
import {
	runtimeToolError,
	buildInterruptedToolResult,
	resolveOutputLimits,
	prepareToolResult,
} from "./tool-results.ts";
import { withAbortSignal, withoutAbortSignal, type Context } from "@tome/kit/context";
import { copyJson, jsonEqual, type JsonValue, type JsonObject } from "@tome/kit/json";
import type { BoundedOutput } from "@tome/kit/output";
import type { ExecutionEnv } from "@tome/environments";
import type { ChildRunHandle, EngineJsonValue } from "@tome/core/engine";
import { isEngineInterruption } from "../execution/interruption.ts";
import { NESTED_TOOL_WORKFLOW, type NestedToolInput, type NestedToolOutput } from "../execution/workflow-steps.ts";
import type {
	NestedCallOptions,
	NestedToolExecutionResult,
	ToolDiagnostic,
	ToolExecutionResult,
	ToolHookCall,
	ToolRegistration,
} from "./tool-execution.ts";
import { clearCommittedProgress } from "../runtime/activity-host.ts";
import { forgetNestedRun, nestedToolParent, recordNestedRun } from "./nested-runs.ts";
import {
	type SingleInvocationParams,
	type SingleInvocationOutcome,
	ToolParkUnwindError,
	cleanupFailedChildRun,
	toolProgressKeyForStep,
	validateAndPrepareArgs,
	runToolGate,
} from "./tool-preparation.ts";
import {
	assertToolControl,
	readToolRecord,
	type NestedIntent,
	readNestedOutput,
	readNestedReceipt,
} from "./tool-receipts.ts";

function nextAttempt(value: unknown, seen: Set<string>): string {
	if (typeof value !== "string" || !value || seen.has(value)) throw new TypeError("Invalid nested retry identity");
	seen.add(value);
	return value;
}

export async function runNested(
	{
		params,
		env,
		readCallMemo,
		activeNested,
		invoke,
	}: {
		params: SingleInvocationParams;
		env: ExecutionEnv | undefined;
		readCallMemo: <T>(prefix: string, key: string, ctx: Context) => Promise<T | undefined>;
		activeNested: Map<string, string>;
		invoke: (params: SingleInvocationParams) => Promise<SingleInvocationOutcome>;
	},
	key: string,
	requestedName: string,
	normalizedArgs: JsonObject,
	nestedCtx: Context,
	nestedOpts: NestedCallOptions | undefined,
	childSignal: AbortSignal,
): Promise<NestedToolExecutionResult> {
	const { host, conversationId, runId, call } = params;
	const memoRunId = params.memoRunId ?? runId;
	const memoStepKey = params.memoStepKey ?? params.stepKey;

	const started = host.now();
	const memoKey = callMemoKey("nested", memoRunId, memoStepKey, key);
	let executionRunId = runId;
	const namespace = nestedOpts?.namespace;
	const existing = await readCallMemo<unknown>("nested", key, nestedCtx);
	if (existing !== undefined) return readNestedReceipt(existing, key, requestedName, namespace, normalizedArgs);
	const startedKey = callMemoKey("nested-started", memoRunId, memoStepKey, key);
	let intent = readToolRecord("intent", await readCallMemo("nested-started", key, nestedCtx));
	if (
		intent &&
		((intent.requestedName ?? intent.name) !== requestedName ||
			intent.namespace !== namespace ||
			!jsonEqual(intent.args, normalizedArgs))
	) {
		throw new NestedCallConflict(key);
	}
	const retries = new Set<string>();
	if (intent && params.startChild) {
		executionRunId = `${runId}:nested:${intent.invocationId}`;
		if (intent.replay === "safe" || intent.gate) {
			// Retry links are immutable. A delayed recovery must not repoint a newer attempt at an older child.
			retries.add(intent.invocationId);
			for (;;) {
				const next: unknown = await host.store.getMemo(`nested-retry:${executionRunId}`, nestedCtx);
				if (next === undefined) break;
				intent = { ...intent, invocationId: nextAttempt(next, retries) };
				executionRunId = `${runId}:nested:${intent.invocationId}`;
			}
		}
	}

	await readCallMemo("nested-wait", key, nestedCtx);
	const resolved = await resolveNestedTool(
		host,
		conversationId,
		nestedCtx,
		requestedName,
		namespace,
		intent?.name,
		callMemoKey("nested-wait", memoRunId, memoStepKey, key),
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

	const parent = params.startChild ? nestedToolParent(nestedCall.parent, memoRunId) : { parentCallId: call.id };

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
			agent: currentAgent,
			conversationId,
			runId: executionRunId,
			signal: childSignal,
			env,
			call: nestedCall,
			tool: nestedTool,
			result: rawResult,
			...(retained ? { retained } : {}),
			reportedDiagnostics,
			...(reportedDetails === undefined ? {} : { reportedDetails }),
			nested: true,
			context: withAbortSignal(childSignal, nestedCtx),
		});
		assertToolControl(prepared.control);
		const warnings = [...prepared.diagnostics];
		const subject =
			intent && nestedTool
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
				{
					idempotencyKey: intent
						? (intent.usageKey ?? `nested-v2:${memoRunId}:${memoStepKey}:${key}:usage`)
						: `${memoKey}:usage`,
				},
				nestedCtx,
			);
		}
		const committed = await host.store.putMemo(
			memoKey,
			{
				name: requestedName,
				...(namespace === undefined ? {} : { namespace }),
				args: normalizedArgs,
				result: copyJson(nestedResult, { omitUndefinedProperties: true }),
			},
			{ ifAbsent: true },
			nestedCtx,
		);
		const saved = readNestedReceipt(committed, key, requestedName, namespace, normalizedArgs);
		if (startedEventEmitted) {
			host.stream.publish({
				type: "tool_end",
				conversationId,
				...(saved.diagnostics.length && { diagnostics: saved.diagnostics }),
				runId: executionRunId,
				callId: key,
				name: nestedName,
				...parent,
				isError: saved.isError,
			});
		}
		if (startedEventEmitted && !params.startChild) {
			await clearCommittedProgress(
				host,
				conversationId,
				runId,
				toolProgressKeyForStep(`${params.stepKey}:${key}`),
				withoutAbortSignal(nestedCtx),
			);
		}
		return saved;
	};

	const finalizeChild = (value: NestedToolOutput, startedEventEmitted: boolean) =>
		finalizeAndMemo(
			nestedTool,
			value.result,
			value.retained,
			value.diagnostics,
			value.details,
			host.now() - started,
			startedEventEmitted,
		);

	const recoverStoppedChild = async (): Promise<NestedToolExecutionResult | undefined> => {
		let step = `${params.stepKey}:${key}`;
		if (params.startChild) {
			// A child may have committed its own result before the parent saved its receipt.
			for (let round = 0; ; round++) {
				step = `exec:${round}`;
				const record = readToolRecord(
					"step",
					await host.store.getMemo(`nested-exec-done:${executionRunId}:${step}`, nestedCtx),
				);
				if (!record) break;
				if (record.kind === "done") {
					const result = await finalizeChild(record.value, false);
					await clearCommittedProgress(
						host,
						conversationId,
						executionRunId,
						undefined,
						withoutAbortSignal(nestedCtx),
					);
					return result;
				}
			}
			if (!nestedTool && !(await toolStepStarted(host.store, "nested-exec", executionRunId, step, nestedCtx)))
				return;
		}
		const nestedProgressKey = toolProgressKeyForStep(step);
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
		if (intent) {
			const recovered = await recoverStoppedChild();
			if (recovered) return recovered;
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
		return recoverStoppedChild();
	};
	const canReplay = (saved: NestedIntent) => saved.replay === "safe" && nestedTool.replay === "safe";
	if (intent && !canReplay(intent) && !intent.gate) {
		const interrupted = await handleInterruptedUnsafe();
		if (interrupted !== undefined) return interrupted;
	} else if (intent && params.startChild) {
		const prevRun = await host.engine?.getRun(executionRunId);
		if (prevRun?.status === "cancelled") {
			if (
				!canReplay(intent) &&
				(await toolStepStarted(host.store, "nested-exec", executionRunId, "exec:0", nestedCtx))
			) {
				const interrupted = await handleInterruptedUnsafe();
				if (interrupted !== undefined) return interrupted;
			} else {
				const successor: unknown = await host.store.putMemo(
					`nested-retry:${executionRunId}`,
					randomUUID(),
					{ ifAbsent: true },
					nestedCtx,
				);
				intent = { ...intent, invocationId: nextAttempt(successor, retries) };
				executionRunId = `${runId}:nested:${intent.invocationId}`;
			}
		}
	}
	const checked = intent
		? { ok: true as const, args: intent.arguments }
		: validateAndPrepareArgs(nestedTool, nestedCall);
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

	let finalArgs = checked.args;
	let pendingGate = intent?.gate;
	if (!intent) {
		const gate = await runToolGate({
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
	const nestedMemoStepKey = `${memoStepKey}/${encodeURIComponent(key)}`;
	if (!intent) {
		if (!params.startChild && needsCallIdentity in nestedTool) {
			await host.store.putMemo(
				toolMemoKey(memoRunId, nestedMemoStepKey, CALL_IDENTITY),
				`nested:${JSON.stringify([memoRunId, nestedMemoStepKey])}`,
				{ ifAbsent: true },
				nestedCtx,
			);
		}
		const invocationId = randomUUID();
		const committed: unknown = await host.store.putMemo<NestedIntent>(
			startedKey,
			{
				name: nestedName,
				...(namespace === undefined ? {} : { namespace, requestedName }),
				args: normalizedArgs,
				arguments: finalArgs,
				replay: nestedTool.replay ?? "unsafe",
				invocationId,
				usageKey: `${memoKey}:usage`,
				...(pendingGate === undefined ? {} : { gate: pendingGate }),
			},
			{ ifAbsent: true },
			nestedCtx,
		);
		intent = readToolRecord("intent", committed);
		if (!intent) throw new TypeError("Missing committed tool intent");
		if (
			intent.name !== nestedName ||
			(intent.requestedName ?? intent.name) !== requestedName ||
			intent.namespace !== namespace ||
			!jsonEqual(intent.args, normalizedArgs)
		) {
			throw new NestedCallConflict(key);
		}
		if (params.startChild) executionRunId = `${runId}:nested:${intent.invocationId}`;
		if (intent.invocationId !== invocationId && !canReplay(intent) && !intent.gate) {
			const interrupted = await handleInterruptedUnsafe();
			if (interrupted !== undefined) return interrupted;
		}
		finalArgs = intent.arguments;
		pendingGate = intent.gate;
	}
	childSignal.throwIfAborted();
	const legacyNestedStepKeys = [...new Set([params.stepKey, ...(params.legacyStepKeys ?? []), memoStepKey])].map(
		(step) => `${step}:${key}`,
	);
	host.stream.publish({
		type: "tool_start",
		conversationId,
		runId: executionRunId,
		callId: key,
		name: nestedName,
		...parent,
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
					namespace: namespace ?? null,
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
			return finalizeChild(readNestedOutput(result.value), true);
		} catch (error) {
			if (childSignal.reason instanceof ToolParkUnwindError) child?.handoff?.();
			if (
				!isEngineInterruption(error) &&
				!isEngineInterruption(childSignal.reason) &&
				!(error instanceof ToolParkUnwindError) &&
				!(childSignal.reason instanceof ToolParkUnwindError)
			) {
				const drained = await cleanupFailedChildRun(
					host,
					conversationId,
					memoRunId,
					memoStepKey,
					executionRunId,
					child,
					error,
					nestedCtx,
				);
				if (drained)
					await clearCommittedProgress(
						host,
						conversationId,
						executionRunId,
						undefined,
						withoutAbortSignal(nestedCtx),
					);
			}
			throw error;
		}
	}
	const outcome = await invoke({
		host,
		conversationId,
		runId,
		memoRunId,
		stepKey: `${params.stepKey}:${key}`,
		memoStepKey: nestedMemoStepKey,
		legacyStepKeys: legacyNestedStepKeys,
		call: { ...nestedCall, arguments: finalArgs },
		tool: nestedTool,
		args: finalArgs,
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
}
