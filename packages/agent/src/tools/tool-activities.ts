import type { ToolResultMessage } from "@tome/ai";
import { withoutAbortSignal } from "@tome/core/context";
import { claimToolStep } from "./tool-step-claims.ts";
import { copyJson, type JsonValue, type JsonObject } from "@tome/core/json";
import { addToolsToAgent } from "../agents/resolve-agent.ts";
import {
	PENDING_GATES_STATE,
	type PendingGate,
	type AgentActivityMap,
	type ExecToolResult,
} from "../execution/workflow-steps.ts";
import { ResetEntry, ToolResultEntry } from "../conversations/entries.ts";
import type { EngineJsonValue } from "@tome/core/engine";
import { errorMessage } from "../errors.ts";
import { conversationId as parseConversationId, entryId as parseEntryId } from "../conversations/record-ids.ts";
import type { BeforeToolDecision } from "../extensions/hooks.ts";
import type {
	NestedToolExecutionResult,
	ToolExecutionResult,
	ToolHookCall,
	ToolRegistration,
	ToolWake,
} from "./tool-execution.ts";
import { clearCommittedProgress, runEachHook, type ActivityHost } from "../runtime/activity-host.ts";
import { ownedSubagentRunIds } from "../subagents/subagent-lifecycle.ts";
import { cancelNestedRuns } from "./nested-runs.ts";
import {
	executeSingleInvocation,
	findToolCall,
	runToolCancel,
	toolProgressKeyForStep,
	validateAndPrepareArgs,
} from "./invocation.ts";
import {
	buildInterruptedToolResult,
	commitToolResultEntry,
	prepareToolResult,
	resolveOutputLimits,
	runtimeToolError,
} from "./tool-results.ts";

import { withHookWorkflow } from "../runtime/hook-workflow.ts";

export function createToolActivities(
	host: ActivityHost,
): Pick<
	AgentActivityMap,
	"tool.gate" | "tool.exec" | "tool.cancel" | "tool.cancelRuns" | "tool.afterTools" | "tool.joinWake"
> {
	return {
		"tool.joinWake": async (wake) => wake,
		"tool.cancelRuns": async (input, actCtx) =>
			host.withStepSpan("tool.cancelRuns", actCtx, async () => {
				const cancelRun = host.engine?.cancelRun;
				if (!cancelRun || input.runIds.length === 0) return null;
				await Promise.all(input.runIds.map((id) => cancelRun.call(host.engine, id, input.reason)));
				return null;
			}),
		"tool.gate": async (input, actCtx) =>
			host.withStepSpan("tool.gate", actCtx, async (context) => {
				const convId = parseConversationId(input.conversationId);
				const gateSnapshot = host.registry.snapshot();
				if (host.wakeGate)
					await host.store.updateState<PendingGate[]>(
						convId,
						PENDING_GATES_STATE,
						(current) => current?.filter((gate) => gate.runId !== actCtx.runId || gate.callId !== input.callId),
						{ forkPolicy: "initial" },
						context,
					);
				const assistantId = parseEntryId(input.assistantEntryId);
				const call = await findToolCall(host, convId, assistantId, input.callId, context);
				const agent = await host.resolveAgent(convId, context);
				const tool = input.unoffered ? undefined : agent.tools.find((t) => t.name === call.name);
				const env = await host.env({ conversationId: convId, agent }, context);
				const idempotencyKey = `${actCtx.runId}:${actCtx.stepKey}:blocked`;

				const reject = async (
					rejectedTool: ToolRegistration | undefined,
					rawResult: ToolExecutionResult,
				): Promise<{ readonly kind: "blocked"; readonly entryId: number }> => {
					const prepared = await prepareToolResult({
						host,
						conversationId: convId,
						runId: actCtx.runId,
						signal: actCtx.signal,
						env,
						call,
						tool: rejectedTool,
						result: rawResult,
						nested: false,
						context,
					});
					const entryId = await commitToolResultEntry(host, convId, call, prepared, idempotencyKey, context);
					return { kind: "blocked", entryId };
				};

				if (!tool) {
					return reject(undefined, runtimeToolError("tool_unavailable", `Tool ${call.name} is not available`));
				}

				const checked = validateAndPrepareArgs(tool, call.arguments);
				if (!checked.ok) {
					return reject(tool, runtimeToolError("invalid_arguments", checked.message));
				}

				const hookApi = host.makeHookApi(
					convId,
					actCtx.runId,
					actCtx.signal,
					env,
					input.wake === undefined ? undefined : (copyJson(input.wake) as unknown as ToolWake),
				);
				let currentArgs = checked.args;

				for (const ext of agent.extensions) {
					const before = ext.hooks?.beforeTool;
					if (!before) continue;
					// biome-ignore lint/suspicious/noConfusingVoidType: Hooks may return without a decision.
					let decision: BeforeToolDecision | undefined | void;
					try {
						const hookCall: ToolHookCall = {
							type: "toolCall",
							id: call.id,
							name: call.name,
							arguments: copyJson(currentArgs) as JsonObject,
						};
						decision = await before(hookCall, hookApi, context);
					} catch (error) {
						if (actCtx.signal.aborted) throw error;
						host.report(error, { kind: "extension_error", extension: ext.name, hook: "beforeTool" }, context);
						return reject(tool, runtimeToolError("hook_error", `beforeTool hook failed: ${errorMessage(error)}`));
					}
					if (!decision) continue;
					if (decision.kind === "block") {
						const isError = decision.isError !== false;
						return reject(tool, {
							output: [],
							isError,
							diagnostics: [{ severity: isError ? "error" : "info", code: "blocked", message: decision.reason }],
						});
					}
					if (decision.kind === "sleep") {
						const hasUntil = decision.sleep.until !== undefined;
						const hasSignals = decision.sleep.signals !== undefined && decision.sleep.signals.length > 0;
						if (!hasUntil && !hasSignals) {
							return reject(
								tool,
								runtimeToolError("invalid_gate", "beforeTool sleep gate requires until or at least one signal"),
							);
						}
						const recheckKey = input.recheckKey;
						if (host.wakeGate && recheckKey !== undefined) {
							await host.store.updateState<PendingGate[]>(
								convId,
								PENDING_GATES_STATE,
								(current) => [
									...(current ?? []),
									{ runId: actCtx.runId, callId: input.callId, key: recheckKey },
								],
								{ forkPolicy: "initial" },
								context,
							);
							if (gateSnapshot !== host.registry.snapshot()) await host.wakeGate(actCtx.runId, recheckKey);
						}
						return {
							kind: "sleep",
							...(host.wakeGate && input.recheckKey !== undefined ? { recheckKey: input.recheckKey } : {}),
							...(decision.sleep.until === undefined ? {} : { until: decision.sleep.until }),
							...(decision.sleep.signals === undefined ? {} : { signals: decision.sleep.signals }),
						};
					}
					if (decision.kind === "allow" && decision.arguments !== undefined) {
						const rechecked = validateAndPrepareArgs(tool, decision.arguments);
						if (!rechecked.ok) {
							return reject(tool, runtimeToolError("invalid_arguments", rechecked.message));
						}
						currentArgs = rechecked.args;
					}
				}

				return { kind: "allow", args: currentArgs as unknown as EngineJsonValue };
			}),

		"tool.exec": async (input, actCtx) =>
			host.withStepSpan("tool.exec", actCtx, async (context) => {
				const convId = parseConversationId(input.conversationId);
				const assistantId = parseEntryId(input.assistantEntryId);
				const doneMemoKey = `tool-done:${actCtx.runId}:${actCtx.stepKey}`;
				const previousDone = await host.store.getMemo<ExecToolResult>(doneMemoKey, context);
				if (previousDone) return previousDone;

				const call = await findToolCall(host, convId, assistantId, input.callId, context);
				const agent = await host.resolveAgent(convId, context);
				const tool = input.unoffered ? undefined : agent.tools.find((t) => t.name === call.name);
				const idempotencyKey = `${actCtx.runId}:${actCtx.stepKey}`;

				const execRound = /:exec:(\d+)$/.exec(actCtx.stepKey);
				const memoStepKey = execRound ? `${actCtx.stepKey.slice(0, execRound.index)}:exec:0` : actCtx.stepKey;
				const legacyStepKeys = execRound
					? Array.from(
							{ length: Number(execRound[1]) },
							(_, index) => `${actCtx.stepKey.slice(0, execRound.index)}:exec:${Number(execRound[1]) - index}`,
						)
					: [];
				if (!tool) {
					await cancelNestedRuns(host, convId, actCtx.runId, memoStepKey, context);
					const env = await host.env({ conversationId: convId, agent }, context);
					const prepared = await prepareToolResult({
						host,
						conversationId: convId,
						runId: actCtx.runId,
						signal: actCtx.signal,
						env,
						call,
						tool: undefined,
						result: runtimeToolError("tool_unavailable", `Tool ${call.name} is not available`),
						nested: false,
						context,
					});
					const entryId = await commitToolResultEntry(host, convId, call, prepared, idempotencyKey, context, {
						doneMemoScopeKey: doneMemoKey,
					});
					return (
						(await host.store.getMemo<ExecToolResult>(doneMemoKey, context)) ?? {
							kind: "done",
							entryId,
							isError: prepared.isError === true,
							...(prepared.control === undefined ? {} : { control: prepared.control }),
						}
					);
				}

				const decision = await claimToolStep(host.store, "tool", actCtx, tool, context);
				if (decision !== "run") {
					await cancelNestedRuns(host, convId, actCtx.runId, memoStepKey, context);
					if (decision === "interrupted" && input.wake !== undefined && tool.cancel) {
						await runToolCancel({
							host,
							conversationId: convId,
							runId: actCtx.runId,
							call,
							tool,
							args: copyJson(input.args) as JsonObject,
							...(input.checkpoint === undefined ? {} : { checkpoint: input.checkpoint as JsonValue }),
							signal: actCtx.signal,
							context,
						});
					}
					const env = await host.env({ conversationId: convId, agent }, context);
					const toolProgressKey = toolProgressKeyForStep(actCtx.stepKey);
					const result =
						decision === "interrupted"
							? await buildInterruptedToolResult(
									host,
									convId,
									actCtx.runId,
									toolProgressKey,
									call.name,
									context,
									{ retain: resolveOutputLimits(tool).retain },
								)
							: runtimeToolError("restart_limit", decision.limit);
					const prepared = await prepareToolResult({
						host,
						conversationId: convId,
						runId: actCtx.runId,
						signal: actCtx.signal,
						env,
						call,
						tool,
						result,
						skipAfterTool: decision !== "interrupted",
						nested: false,
						context,
					});
					const entryId = await commitToolResultEntry(host, convId, call, prepared, idempotencyKey, context, {
						doneMemoScopeKey: doneMemoKey,
					});
					await clearCommittedProgress(host, convId, actCtx.runId, toolProgressKey, withoutAbortSignal(context));
					return (
						(await host.store.getMemo<ExecToolResult>(doneMemoKey, context)) ?? {
							kind: "done",
							entryId,
							isError: prepared.isError === true,
						}
					);
				}

				host.stream.publish({
					type: "tool_start",
					conversationId: convId,
					runId: actCtx.runId,
					callId: call.id,
					name: call.name,
				});

				const outcome = await executeSingleInvocation({
					host,
					conversationId: convId,
					runId: actCtx.runId,
					stepKey: actCtx.stepKey,
					memoStepKey,
					legacyStepKeys,
					...(actCtx.startChild === undefined ? {} : { startChild: actCtx.startChild.bind(actCtx) }),
					call,
					tool,
					args: copyJson(input.args) as JsonObject,
					nested: false,
					emitProgress: true,
					...(input.checkpoint === undefined ? {} : { checkpoint: input.checkpoint as JsonValue }),
					...(input.wake === undefined ? {} : { wake: input.wake as unknown as ToolWake }),
					signal: actCtx.signal,
					context,
				});

				if ("park" in outcome) {
					const parked: ExecToolResult =
						outcome.park.kind === "sleep"
							? {
									kind: "park_sleep",
									...(outcome.park.until === undefined ? {} : { until: outcome.park.until }),
									...(outcome.park.signals === undefined ? {} : { signals: outcome.park.signals }),
									...(outcome.park.checkpoint === undefined
										? {}
										: { checkpoint: copyJson(outcome.park.checkpoint) }),
								}
							: {
									kind: "park_wait",
									...(outcome.park.until === undefined ? {} : { until: outcome.park.until }),
									runIds: [...outcome.park.runIds],
									policy: outcome.park.policy ?? "allSettled",
									...(outcome.park.cancelRemaining === undefined
										? {}
										: { cancelRemaining: outcome.park.cancelRemaining }),
									...(outcome.park.checkpoint === undefined
										? {}
										: { checkpoint: copyJson(outcome.park.checkpoint) }),
								};
					const committed = await host.store.putMemo<ExecToolResult>(
						doneMemoKey,
						parked,
						{ ifAbsent: true },
						context,
					);
					if (committed.kind !== "done") {
						host.stream.publish({
							type: "tool_parked",
							conversationId: convId,
							runId: actCtx.runId,
							callId: call.id,
							kind: committed.kind === "park_sleep" ? "sleep" : "wait",
						});
					}
					return committed;
				}

				const finalResult = await prepareToolResult({
					host,
					conversationId: convId,
					runId: actCtx.runId,
					signal: actCtx.signal,
					env: outcome.env,
					call,
					tool,
					result: outcome.result,
					retained: outcome.retained,
					reportedDiagnostics: outcome.diagnostics,
					...(outcome.details === undefined ? {} : { reportedDetails: outcome.details }),
					nested: false,
					context,
				});

				const entryId = await commitToolResultEntry(host, convId, call, finalResult, idempotencyKey, context, {
					doneMemoScopeKey: doneMemoKey,
					durationMs: outcome.durationMs,
				});

				host.stream.publish({
					type: "tool_end",
					conversationId: convId,
					runId: actCtx.runId,
					callId: call.id,
					name: call.name,
					isError: finalResult.isError === true,
				});

				return (
					(await host.store.getMemo<ExecToolResult>(doneMemoKey, context)) ?? {
						kind: "done",
						entryId,
						isError: finalResult.isError === true,
						...(finalResult.control === undefined ? {} : { control: finalResult.control }),
					}
				);
			}),

		"tool.cancel": async (input, actCtx) =>
			host.withStepSpan("tool.cancel", actCtx, async (context) => {
				const convId = parseConversationId(input.conversationId);
				const assistantId = parseEntryId(input.assistantEntryId);
				if (host.wakeGate) {
					await host.store.updateState<PendingGate[]>(
						convId,
						PENDING_GATES_STATE,
						(current) => current?.filter((gate) => gate.runId !== actCtx.runId || gate.callId !== input.callId),
						{ forkPolicy: "initial" },
						context,
					);
				}
				const toolPrefix = /:cancel:\d+$/.test(actCtx.stepKey)
					? actCtx.stepKey.replace(/:cancel:\d+$/, ":exec:0")
					: actCtx.stepKey;
				await cancelNestedRuns(host, convId, actCtx.runId, toolPrefix, context);
				const execStep = /:cancel:(\d+)$/.test(actCtx.stepKey)
					? actCtx.stepKey.replace(/:cancel:(\d+)$/, ":exec:$1")
					: undefined;
				const doneMemo =
					execStep === undefined
						? undefined
						: await host.store.getMemo<ExecToolResult>(`tool-done:${actCtx.runId}:${execStep}`, context);
				if (doneMemo?.kind === "done") return null;
				const checkpoint =
					doneMemo !== undefined && (doneMemo.kind === "park_sleep" || doneMemo.kind === "park_wait")
						? doneMemo.checkpoint
						: input.checkpoint;
				const call = await findToolCall(host, convId, assistantId, input.callId, context);
				const agent = await host.resolveAgent(convId, context);
				const tool = agent.tools.find((t) => t.name === call.name);
				if (execStep !== undefined && tool?.cancel) {
					await runToolCancel({
						host,
						conversationId: convId,
						runId: actCtx.runId,
						call,
						tool,
						args: copyJson(input.args) as JsonObject,
						...(checkpoint === undefined ? {} : { checkpoint: checkpoint as JsonValue }),
						signal: actCtx.signal,
						context,
					});
				}
				await commitToolResultEntry(
					host,
					convId,
					call,
					runtimeToolError("aborted", `Tool ${call.name} was aborted`),
					`${actCtx.runId}:${actCtx.stepKey}:aborted`,
					context,
				);
				return null;
			}),

		"tool.afterTools": async (input, actCtx) =>
			host.withStepSpan("tool.afterTools", actCtx, async (context) => {
				const convId = parseConversationId(input.conversationId);
				const agent = await host.resolveAgent(convId, context);
				const env = await host.env({ conversationId: convId, agent }, context);
				const hookApi = host.makeHookApi(convId, actCtx.runId, actCtx.signal, env);

				const results: NestedToolExecutionResult[] = [];
				for (const rawId of input.toolResultEntryIds) {
					const entry = await host.store.getEntry(convId, parseEntryId(rawId), context);
					const msg = entry?.model?.find((m): m is ToolResultMessage => m.role === "toolResult");
					if (!msg) continue;
					results.push({
						callId: msg.toolCallId,
						output: msg.content,
						isError: msg.isError,
						...(msg.details === undefined ? {} : { details: msg.details as JsonValue }),
						diagnostics: ToolResultEntry.is(entry) ? (entry.data?.diagnostics ?? []) : [],
						durationMs: msg.durationMs ?? 0,
					});
				}

				const allToolsTerminated =
					input.toolResultEntryIds.length > 0 &&
					input.controls.length === input.toolResultEntryIds.length &&
					input.controls.every((c) => c.terminate === true);

				const mergedControl: { addTools: string[]; terminate: boolean; handoff?: string } = {
					addTools: [],
					terminate: allToolsTerminated,
				};
				for (const c of input.controls) {
					if (c.addTools?.length) mergedControl.addTools.push(...c.addTools);
					if (c.handoff !== undefined) mergedControl.handoff = c.handoff;
				}

				await runEachHook(
					agent,
					"afterTools",
					async (hook, extension) => {
						const decision = await hook(
							results,
							withHookWorkflow(hookApi, actCtx, extension, host.report),
							context,
						);
						if (!decision) return;
						if (decision.addTools?.length) mergedControl.addTools.push(...decision.addTools);
						if (decision.terminate) mergedControl.terminate = true;
						if (decision.handoff !== undefined) mergedControl.handoff = decision.handoff;
					},
					host,
					actCtx.signal,
					context,
				);

				if (mergedControl.addTools.length > 0) {
					await addToolsToAgent(
						host.store,
						convId,
						mergedControl.addTools,
						{ idempotencyKey: `${actCtx.runId}:${actCtx.stepKey}:addTools` },
						context,
					);
				}

				let handoffApplied = false;
				if (mergedControl.handoff !== undefined) {
					const now = host.now();
					const [entry] = await host.store.appendEntries(
						convId,
						[
							{
								kind: ResetEntry.kind,
								timestamp: now,
								head: "self",
								model: [{ role: "user", content: mergedControl.handoff, timestamp: now }],
							},
						],
						{ idempotencyKey: `${actCtx.runId}:${actCtx.stepKey}:handoff`, now },
						context,
					);
					host.contextCache.delete(convId);
					if (!entry) throw new Error("Missing saved handoff entry.");
					host.stream.publish({ type: "entry_appended", conversationId: convId, entries: [entry] });
					handoffApplied = true;
				}

				return {
					terminate: mergedControl.terminate,
					handoffApplied,
					...(mergedControl.terminate
						? { ownedSubagentRunIds: await ownedSubagentRunIds(host.store, convId, actCtx.runId, context) }
						: {}),
				};
			}),
	};
}
