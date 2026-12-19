import { claimToolStep } from "./tool-step-claims.ts";
import {
	PENDING_GATES_STATE,
	type PendingGate,
	type NestedToolGateResult,
	type NestedToolOutput,
	type NestedToolStepResult,
	type AgentActivityMap,
} from "../execution/workflow-steps.ts";
import { withoutAbortSignal } from "@tome/core/context";
import { copyJson } from "@tome/core/json";
import { conversationId as parseConversationId } from "../conversations/record-ids.ts";
import { clearCommittedProgress, type ActivityHost } from "../runtime/activity-host.ts";
import { gateMemoKey } from "./nested-subject.ts";
import { cancelNestedRuns } from "./nested-runs.ts";
import {
	executeSingleInvocation,
	runNestedToolGate,
	runToolCancel,
	toolProgressKeyForStep,
	validateAndPrepareArgs,
} from "./invocation.ts";
import {
	boundContent,
	buildInterruptedToolResult,
	resolveOutputLimits,
	runtimeToolError,
	truncationDiagnostic,
} from "./tool-results.ts";

export function createNestedToolActivities(
	host: ActivityHost,
): Pick<AgentActivityMap, "tool.nestedGate" | "tool.nestedExec" | "tool.nestedCancel"> {
	return {
		"tool.nestedGate": (input, actCtx) =>
			host.withStepSpan("tool.nestedGate", actCtx, async (context) => {
				const doneKey = gateMemoKey(actCtx.runId, actCtx.stepKey);
				const previous = await host.store.getMemo<NestedToolGateResult>(doneKey, context);
				if (previous) return previous;
				const conversationId = parseConversationId(input.conversationId);
				const registryToken = host.gateRegistryToken?.();
				if (host.wakeGate)
					await host.store.updateState<PendingGate[]>(
						conversationId,
						PENDING_GATES_STATE,
						(current) => current?.filter((gate) => gate.runId !== actCtx.runId || gate.callId !== input.call.id),
						{ forkPolicy: "initial" },
						context,
					);
				let result: NestedToolGateResult;
				if (
					input.wake === undefined &&
					!input.recheck &&
					(input.gate.registryToken === undefined || input.gate.registryToken === registryToken)
				) {
					result = { kind: "sleep", args: input.call.arguments, gate: input.gate };
				} else {
					const agent = await host.resolveAgent(conversationId, context);
					const tool = agent.callable.find((candidate) => candidate.name === input.call.name);
					const checked = tool && validateAndPrepareArgs(tool, input.gate.arguments ?? input.call.arguments);
					if (!tool)
						result = {
							kind: "blocked",
							result: runtimeToolError("tool_unavailable", `Tool ${input.call.name} is not callable`),
						};
					else if (!checked?.ok)
						result = {
							kind: "blocked",
							result: runtimeToolError("invalid_arguments", checked ? checked.message : "Invalid arguments"),
						};
					else
						result = await runNestedToolGate({
							host,
							agent,
							tool,
							call: { ...input.call, arguments: checked.args },
							...(input.gate.arguments === undefined ? {} : { rawArguments: input.gate.arguments }),
							hookApi: host.makeHookApi(
								conversationId,
								actCtx.runId,
								actCtx.signal,
								await host.env({ conversationId, agent }, context),
								input.wake,
							),
							context,
							signal: actCtx.signal,
							startIndex: input.gate.arguments === undefined ? input.gate.index : 0,
							...(registryToken === undefined ? {} : { registryToken }),
						});
				}
				if (result.kind === "sleep" && input.gate.arguments === undefined) {
					result = { ...result, gate: { index: result.gate.index, sleep: result.gate.sleep } };
				}
				if (
					result.kind === "sleep" &&
					input.gate.arguments !== undefined &&
					host.wakeGate &&
					input.recheckKey !== undefined
				) {
					const key = input.recheckKey;
					await host.store.updateState<PendingGate[]>(
						conversationId,
						PENDING_GATES_STATE,
						(current) => [...(current ?? []), { runId: actCtx.runId, callId: input.call.id, key }],
						{ forkPolicy: "initial" },
						context,
					);
					result = { ...result, recheckKey: key };
					if (registryToken !== host.gateRegistryToken?.()) await host.wakeGate(actCtx.runId, key);
				}

				const committed = await host.store.putMemo(
					doneKey,
					copyJson(result, {
						omitUndefinedProperties: true,
					}) as unknown as NestedToolGateResult,
					{ ifAbsent: true },
					context,
				);
				if (committed.kind === "sleep")
					host.stream.publish({
						type: "tool_parked",
						conversationId,
						runId: actCtx.runId,
						callId: input.progressCallId,
						kind: "sleep",
						...(input.call.parent === undefined
							? {}
							: { parentRunId: input.call.parent.runId, parentCallId: input.call.parent.callId }),
					});
				return committed;
			}),
		"tool.nestedExec": (input, actCtx) =>
			host.withStepSpan("tool.nestedExec", actCtx, async (context) => {
				const conversationId = parseConversationId(input.conversationId);
				const doneKey = `nested-exec-done:${actCtx.runId}:${actCtx.stepKey}`;
				const previous = await host.store.getMemo<NestedToolStepResult>(doneKey, context);
				if (previous) return previous;
				const agent = await host.resolveAgent(conversationId, context);
				const tool = agent.callable.find((candidate) => candidate.name === input.call.name);
				const failure = (code: string, message: string): NestedToolStepResult => ({
					kind: "done",
					value: {
						result: runtimeToolError(code, message),
						retained: { text: "", droppedBytes: 0, droppedLines: 0 },
						diagnostics: [],
						durationMs: 0,
					},
				});
				if (!tool) {
					await cancelNestedRuns(host, conversationId, input.memoRunId, input.memoStepKey, context);
					return host.store.putMemo(
						doneKey,
						failure("tool_unavailable", `Tool ${input.call.name} is not callable`),
						{ ifAbsent: true },
						context,
					);
				}
				const decision = await claimToolStep(host.store, "nested-exec", actCtx, tool, context);
				if (decision !== "run") {
					await cancelNestedRuns(host, conversationId, input.memoRunId, input.memoStepKey, context);
					if (decision !== "interrupted")
						return host.store.putMemo(
							doneKey,
							failure("restart_limit", decision.limit),
							{ ifAbsent: true },
							context,
						);
					if (input.wake !== undefined) {
						await runToolCancel({
							host,
							conversationId,
							runId: actCtx.runId,
							call: input.call,
							tool,
							args: input.call.arguments,
							...(input.checkpoint === undefined ? {} : { checkpoint: input.checkpoint }),
							signal: actCtx.signal,
							context,
						});
					}
					const nestedProgressKey = toolProgressKeyForStep(actCtx.stepKey);
					const interruptedResult = await buildInterruptedToolResult(
						host,
						conversationId,
						actCtx.runId,
						nestedProgressKey,
						tool.name,
						context,
						{ retain: resolveOutputLimits(tool).retain },
					);
					const committed = await host.store.putMemo(
						doneKey,
						copyJson(
							{
								kind: "done",
								value: {
									result: interruptedResult,
									retained: { text: "", droppedBytes: 0, droppedLines: 0 },
									diagnostics: [],
									durationMs: 0,
								},
							},
							{ omitUndefinedProperties: true },
						) as unknown as NestedToolStepResult,
						{ ifAbsent: true },
						context,
					);
					await clearCommittedProgress(
						host,
						conversationId,
						actCtx.runId,
						nestedProgressKey,
						withoutAbortSignal(context),
					);
					return committed;
				}
				const outcome = await executeSingleInvocation({
					host,
					conversationId,
					runId: actCtx.runId,
					stepKey: actCtx.stepKey,
					memoRunId: input.memoRunId,
					memoStepKey: input.memoStepKey,
					legacyStepKeys: input.legacyStepKeys,
					call: input.call,
					tool,
					args: input.call.arguments,
					nested: true,
					emitProgress: input.emitProgress,
					progressCallId: input.progressCallId,
					...(actCtx.startChild === undefined ? {} : { startChild: actCtx.startChild.bind(actCtx) }),
					...(input.checkpoint === undefined ? {} : { checkpoint: input.checkpoint }),
					...(input.wake === undefined ? {} : { wake: input.wake }),
					signal: actCtx.signal,
					context,
				});
				let saved: NestedToolStepResult;
				if ("park" in outcome) {
					saved = { kind: "park", park: outcome.park };
				} else {
					const limits = resolveOutputLimits(tool);
					let result = outcome.result;
					const extraDiagnostics = [...outcome.diagnostics];
					if (result.output !== undefined) {
						const bounded = boundContent(result.output, limits);
						if (bounded.droppedBytes > 0 || bounded.droppedLines > 0) {
							result = { ...result, output: bounded.content };
							extraDiagnostics.push(truncationDiagnostic(bounded, limits.retain));
						}
					}
					if (result.structuredOutput !== undefined) {
						try {
							copyJson(result.structuredOutput, { omitUndefinedProperties: true });
						} catch (error) {
							const { structuredOutput: _, ...rest } = result;
							result = { ...rest, isError: true };
							extraDiagnostics.push({
								severity: "error",
								code: "invalid_structured_output",
								message: `Tool ${tool.name} returned non-JSON structuredOutput: ${error instanceof Error ? error.message : String(error)}`,
							});
						}
					}
					saved = {
						kind: "done",
						value: {
							result,
							retained: outcome.retained,
							diagnostics: extraDiagnostics,
							...(outcome.details === undefined ? {} : { details: outcome.details }),
							durationMs: outcome.durationMs,
						} satisfies NestedToolOutput,
					};
				}
				const committed = await host.store.putMemo(
					doneKey,
					copyJson(saved, { omitUndefinedProperties: true }) as unknown as NestedToolStepResult,
					{ ifAbsent: true },
					context,
				);
				if (committed.kind === "park") {
					host.stream.publish({
						type: "tool_parked",
						conversationId,
						runId: actCtx.runId,
						callId: input.progressCallId,
						kind: committed.park.kind,
						...(input.call.parent === undefined
							? {}
							: { parentRunId: input.call.parent.runId, parentCallId: input.call.parent.callId }),
					});
				}
				return committed;
			}),
		"tool.nestedCancel": (input, actCtx) =>
			host.withStepSpan("tool.nestedCancel", actCtx, async (context) => {
				const conversationId = parseConversationId(input.conversationId);
				if (host.wakeGate)
					await host.store.updateState<PendingGate[]>(
						conversationId,
						PENDING_GATES_STATE,
						(current) => current?.filter((gate) => gate.runId !== actCtx.runId || gate.callId !== input.call.id),
						{ forkPolicy: "initial" },
						context,
					);
				await cancelNestedRuns(host, conversationId, input.memoRunId, input.memoStepKey, context);
				if (input.gateOnly) return null;
				const execStep = actCtx.stepKey.replace(/^cancel:/, "exec:");
				const parked = await host.store.getMemo<NestedToolStepResult>(
					`nested-exec-done:${actCtx.runId}:${execStep}`,
					context,
				);
				if (parked?.kind === "done") return null;
				const checkpoint = parked?.kind === "park" ? parked.park.checkpoint : input.checkpoint;
				const agent = await host.resolveAgent(conversationId, context);
				const tool = agent.callable.find((candidate) => candidate.name === input.call.name);
				if (tool?.cancel) {
					await runToolCancel({
						host,
						conversationId,
						runId: actCtx.runId,
						call: input.call,
						tool,
						args: input.call.arguments,
						...(checkpoint === undefined ? {} : { checkpoint }),
						signal: actCtx.signal,
						context,
					});
				}
				return null;
			}),
	};
}
