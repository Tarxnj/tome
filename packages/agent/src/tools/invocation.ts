import { saveStreamProgress } from "../store/stream-checkpoints.ts";
import { raceWithAbort } from "@tome/spine/platform";
import { runtimeToolError, resolveOutputLimits } from "./tool-results.ts";
import { withAbortSignal, withoutAbortSignal, type Context } from "@tome/spine/context";
import { cloneJson, copyJson, jsonEqual, type JsonValue, type JsonObject } from "@tome/spine/json";
import { OutputBuffer, PROGRESS_BYTES_PER_SECOND, Progress, type BoundedOutput } from "@tome/spine/output";
import { invalidPark, isToolPark, parkOrigins, type ParkCarrier } from "../agents/tool-suspension.ts";
import { readDefinedState, updateDefinedState, writeDefinedState } from "../conversations/state.ts";
import { errorMessage } from "../errors.ts";
import { createWorkflowLauncher, type WorkflowRequest } from "../runtime/extension-workflows.ts";
import type { ChildRunHandle, EngineJsonValue, RunOutcome } from "@tome/core/engine";
import { isEngineInterruption } from "../execution/interruption.ts";
import type { ForkStatePolicy } from "../conversations/conversation-records.ts";
import type {
	NestedCallOptions,
	NestedToolCall,
	NestedToolExecutionResult,
	ToolDiagnostic,
	ToolExecutionApi,
	ToolPark,
} from "./tool-execution.ts";
import { cancelNestedRuns, forgetNestedRun, nestedToolParent, recordNestedRun } from "./nested-runs.ts";
import {
	type SingleInvocationParams,
	type SingleInvocationOutcome,
	ToolParkUnwindError,
	cleanupFailedChildRun,
	toolProgressKeyForStep,
	validateAndPrepareArgs,
} from "./tool-preparation.ts";
import { copyArguments, copyToolWake, toolMemoKey } from "./tool-input.ts";
import { runNested } from "./nested-invocation.ts";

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
	const identity = {
		callId: params.progressCallId ?? call.id,
		...nestedToolParent(call.parent, memoRunId),
	};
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
				...identity,
				...(!emitProgress && { emitProgress }),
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
					...identity,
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
	const execRoundMatch = params.legacyNestedKeys ? null : /(?:^|:)exec:(\d+)$/.exec(params.stepKey);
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
	function executeTool(
		name: string,
		args: JsonObject,
		ctx: Context,
		options: NestedCallOptions & { readonly wait: false },
	): Promise<NestedToolCall>;
	function executeTool(
		name: string,
		args: JsonObject,
		ctx: Context,
		options?: NestedCallOptions & { readonly wait?: true },
	): Promise<NestedToolExecutionResult>;
	async function executeTool(
		nestedName: string,
		nestedArgs: JsonObject,
		nestedCtx: Context,
		nestedOpts?: NestedCallOptions & { readonly wait?: boolean },
	): Promise<NestedToolExecutionResult | NestedToolCall> {
		if (ended) throw new Error(`Tool call ${call.id} has settled`);
		signal.throwIfAborted();
		const seq = ++nestedCounter;
		const key = nestedOpts?.key ?? (execRoundIndex > 0 ? `r${execRoundIndex}:nested-${seq}` : `nested-${seq}`);
		nestedCtx.abortSignal?.throwIfAborted();
		const normalizedArgs = copyArguments(nestedArgs, true);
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
		const promise = runNested(
			{ params, env, readCallMemo, activeNested, invoke: executeSingleInvocation },
			key,
			nestedName,
			normalizedArgs,
			childContext,
			nestedOpts,
			childController.signal,
		).finally(() => {
			activeNested.delete(key);
			childControllers.delete(childController);
			signal.removeEventListener("abort", onParentAbort);
		});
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
	}

	const { startChild } = params;
	const runWorkflow = startChild
		? createWorkflowLauncher(
				signal,
				<R extends EngineJsonValue>(key: string, options: WorkflowRequest<JsonValue>): Promise<RunOutcome<R>> => {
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
							child = await startChild<JsonValue, R>(childKey, {
								...options,
								runId: childRunId,
								parentClosePolicy: "cancel",
							});
							const outcome = await raceWithAbort(child.result(), childSignal);
							childSignal.throwIfAborted();
							await forgetNestedRun(host, conversationId, memoRunId, memoStepKey, childRunId, childCtx);
							return outcome;
						} catch (error) {
							if (error instanceof ToolParkUnwindError || childSignal.reason instanceof ToolParkUnwindError) {
								child?.handoff?.();
							} else if (!isEngineInterruption(error) && !isEngineInterruption(childSignal.reason)) {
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
					childPromises.push(run);
					return run;
				},
				() => {
					if (ended) throw new Error(`Tool call ${call.id} has settled`);
				},
			)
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
		...(params.wake === undefined ? {} : { wake: copyToolWake(params.wake) }),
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
			diagnostics.push(cloneJson(diag));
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
			return host.store.putMemo<T>(toolMemoKey(memoRunId, memoStepKey, key), value, memoOpts, c ?? context);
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
				{ scopeKey: toolMemoKey(memoRunId, memoStepKey, memo.key), value: memo.value },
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
		// A replacement registration must accept the approved values without rewriting them.
		const checked = validateAndPrepareArgs(tool, { ...call, arguments: args }, "approved");
		if (!checked.ok)
			return {
				result: runtimeToolError("invalid_arguments", checked.message),
				retained: snapshotRetained(),
				diagnostics,
				env,
				durationMs: 0,
			};
		const raw = await tool.execute(checked.args, api, withAbortSignal(signal, context));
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
			const snapshot = cloneJson(wait);
			const park = checkpoint === undefined ? snapshot : { ...snapshot, checkpoint: copyJson(checkpoint) };
			parked = true;
			return { park };
		}
		const { details, ...result } = raw ?? {};
		return {
			result: details === undefined ? result : { ...result, details: copyJson(details) },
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
			if (persistEnabled && (interruption || signal.aborted)) {
				try {
					const snap = buffer.snapshot();
					if (snap.text.length > 0 || detailsValue !== undefined || diagnostics.length > 0) {
						await persistToolProgress(snap);
					}
				} catch (error) {
					host.report(error, { kind: "host_error", callback: "store.putProgress" }, persistContext);
				}
			}
		}
	}
}
