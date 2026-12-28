import { errorMessage } from "../errors.ts";
import { assertToolControl, readToolRecord } from "./tool-receipts.ts";
import { claimToolStep } from "./tool-step-claims.ts";
import { resolveChildTool } from "./resolve-nested-tool.ts";
import {
	PENDING_GATES_STATE,
	type PendingGate,
	type NestedToolGateResult,
	type NestedToolOutput,
	type NestedToolStepResult,
	type AgentActivityMap,
} from "../execution/workflow-steps.ts";
import { cloneJson, copyJson } from "@tome/spine/json";
import { conversationId as parseConversationId } from "../conversations/record-ids.ts";
import type { ActivityHost } from "../runtime/activity-host.ts";
import { gateMemoKey } from "./nested-subject.ts";
import { cancelNestedRuns, nestedRunIds, nestedToolParent } from "./nested-runs.ts";
import { executeSingleInvocation } from "./invocation.ts";
import {
	clearPendingGates,
	runToolGate,
	runToolCancel,
	runToolStep,
	toolProgressKeyForStep,
	validateAndPrepareArgs,
} from "./tool-preparation.ts";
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
				const previous = readToolRecord("gate", await host.store.getMemo(doneKey, context));
				if (previous) return previous;
				const conversationId = parseConversationId(input.conversationId);
				const registryToken = host.gateRegistryToken?.();
				const observed = registryToken ?? host.registry.snapshot();
				await clearPendingGates(host, conversationId, actCtx.runId, context, input.call.id);
				let result: NestedToolGateResult;
				if (
					input.wake === undefined &&
					!input.recheck &&
					(input.gate.registryToken === undefined || input.gate.registryToken === registryToken)
				) {
					result = { kind: "sleep", args: input.call.arguments, gate: input.gate };
				} else {
					const { agent, tool } = await resolveChildTool(host, conversationId, input, context);
					const args = input.gate.arguments ?? input.call.arguments;
					if (!tool)
						result = {
							kind: "blocked",
							result: runtimeToolError("tool_unavailable", `Tool ${input.call.name} is not callable`),
						};
					else {
						const checked = validateAndPrepareArgs(tool, { ...input.call, arguments: args });
						if (!checked.ok)
							result = {
								kind: "blocked",
								result: runtimeToolError("invalid_arguments", checked.message),
							};
						else
							result = await runToolGate({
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
					if (observed !== (host.gateRegistryToken?.() ?? host.registry.snapshot()))
						await host.wakeGate(actCtx.runId, key);
				}

				const committed = await host.store.putMemo(doneKey, cloneJson(result), { ifAbsent: true }, context);
				if (committed.kind === "sleep")
					host.stream.publish({
						type: "tool_parked",
						conversationId,
						runId: actCtx.runId,
						callId: input.progressCallId,
						kind: "sleep",
						...nestedToolParent(input.call.parent, input.memoRunId),
					});
				return committed;
			}),
		"tool.nestedExec": (input, actCtx) =>
			runToolStep(host, "tool.nestedExec", actCtx, input.conversationId, async (context, conversationId) => {
				const doneKey = `nested-exec-done:${actCtx.runId}:${actCtx.stepKey}`;
				const previous = readToolRecord("step", await host.store.getMemo(doneKey, context));
				if (previous?.kind === "park")
					actCtx.restoreChildHandoffs?.(
						await nestedRunIds(host, conversationId, input.memoRunId, input.memoStepKey, context),
					);
				if (previous) return previous;
				const { tool } = await resolveChildTool(host, conversationId, input, context);
				const decision = await claimToolStep(host.store, "nested-exec", actCtx, tool, context);
				if ("code" in decision) {
					await cancelNestedRuns(host, conversationId, input.memoRunId, input.memoStepKey, context);
					if (decision.code === "interrupted" && input.wake !== undefined && tool?.cancel) {
						await runToolCancel({
							host,
							conversationId,
							activity: actCtx,
							call: input.call,
							tool,
							args: input.call.arguments,
							...(input.checkpoint === undefined ? {} : { checkpoint: input.checkpoint }),
							context,
						});
					}
					const result =
						decision.code === "tool_unavailable"
							? runtimeToolError(decision.code, `Tool ${input.call.name} is not callable`)
							: await buildInterruptedToolResult(
									host,
									conversationId,
									actCtx.runId,
									toolProgressKeyForStep(actCtx.stepKey),
									input.call.name,
									context,
									{ ...decision, retain: resolveOutputLimits(tool).retain },
								);
					return host.store.putMemo(
						doneKey,
						cloneJson<NestedToolStepResult>({
							kind: "done",
							value: {
								result,
								retained: { text: "", droppedBytes: 0, droppedLines: 0 },
								diagnostics: [],
								durationMs: 0,
							},
						}),
						{ ifAbsent: true },
						context,
					);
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
					...decision,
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
					assertToolControl(result.control);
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
								message: `Tool ${input.call.name} returned non-JSON structuredOutput: ${errorMessage(error)}`,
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
				const committed = await host.store.putMemo(doneKey, cloneJson(saved), { ifAbsent: true }, context);
				if (committed.kind === "park") {
					host.stream.publish({
						type: "tool_parked",
						conversationId,
						runId: actCtx.runId,
						callId: input.progressCallId,
						kind: committed.park.kind,
						...nestedToolParent(input.call.parent, input.memoRunId),
					});
				}
				return committed;
			}),
		"tool.nestedCancel": (input, actCtx) =>
			host.withStepSpan("tool.nestedCancel", actCtx, async (context) => {
				const conversationId = parseConversationId(input.conversationId);
				await clearPendingGates(host, conversationId, actCtx.runId, context, input.call.id);
				await cancelNestedRuns(host, conversationId, input.memoRunId, input.memoStepKey, context);
				if (input.gateOnly) return null;
				const execStep = actCtx.stepKey.replace(/^cancel:/, "exec:");
				const parked = readToolRecord(
					"step",
					await host.store.getMemo(`nested-exec-done:${actCtx.runId}:${execStep}`, context),
				);
				if (parked?.kind === "done" || (!parked && execStep === "exec:0")) return null;
				const checkpoint = parked?.kind === "park" ? parked.park.checkpoint : input.checkpoint;
				const { tool } = await resolveChildTool(host, conversationId, input, context);
				if (tool?.cancel) {
					await runToolCancel({
						host,
						conversationId,
						activity: actCtx,
						call: input.call,
						tool,
						args: input.call.arguments,
						...(checkpoint === undefined ? {} : { checkpoint }),
						context,
					});
				}
				return null;
			}),
	};
}
