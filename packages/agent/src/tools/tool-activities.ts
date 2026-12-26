import type { Context } from "@tome/spine/context";
import { readToolRecord } from "./tool-receipts.ts";
import { CALL_IDENTITY, copyArguments, needsCallIdentity, toolMemoKey } from "./tool-input.ts";
import type { ToolResultMessage } from "@tome/ai";
import { claimToolStep, toolStepStarted } from "./tool-step-claims.ts";
import { copyJson } from "@tome/spine/json";
import type { AgentState } from "../agents/agent-options.ts";
import { addToolsToAgent, AGENT_STATE_NS } from "../agents/resolve-agent.ts";
import {
	PENDING_GATES_STATE,
	type PendingGate,
	type AgentActivityMap,
	type ExecToolResult,
} from "../execution/workflow-steps.ts";
import { ResetEntry, ToolResultEntry } from "../conversations/entries.ts";
import { conversationId as parseConversationId, entryId as parseEntryId } from "../conversations/record-ids.ts";
import type { NestedToolExecutionResult, ToolExecutionResult, ToolControl } from "./tool-execution.ts";
import { runEachHook, type ActivityHost } from "../runtime/activity-host.ts";
import { delegationPredatesCall } from "../subagents/subagent-lifecycle.ts";
import { cancelNestedRuns, nestedRunIds } from "./nested-runs.ts";
import { executeSingleInvocation } from "./invocation.ts";
import {
	findToolCall,
	clearPendingGates,
	runToolGate,
	runToolCancel,
	runToolStep,
	toolProgressKeyForStep,
	validateAndPrepareArgs,
} from "./tool-preparation.ts";
import {
	buildInterruptedToolResult,
	commitToolResultEntry,
	prepareToolResult,
	resolveOutputLimits,
	runtimeToolError,
} from "./tool-results.ts";
import { createWorkflowHookApi } from "../runtime/hook-workflow.ts";

export function createToolActivities(
	host: ActivityHost,
): Pick<
	AgentActivityMap,
	"tool.gate" | "tool.exec" | "tool.cancel" | "tool.cancelRuns" | "tool.afterTools" | "tool.joinWake"
> {
	const resultKey = (runId: string, step: string) => `tool-done:${runId}:${step}`;
	const readResult = async (key: string, context: Context) =>
		readToolRecord("exec", await host.store.getMemo(key, context));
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
				const doneMemoScopeKey = resultKey(actCtx.runId, actCtx.stepKey);
				const blocked = (entryId: number, control?: ToolControl) => ({
					kind: "blocked" as const,
					entryId,
					...(control === undefined ? {} : { control }),
				});
				const previous = await readResult(doneMemoScopeKey, context);
				if (previous?.kind === "done") return blocked(previous.entryId, previous.control);
				const gateSnapshot = host.registry.snapshot();
				await clearPendingGates(host, convId, actCtx.runId, context, input.callId);
				const assistantId = parseEntryId(input.assistantEntryId);
				const call = await findToolCall(host, convId, assistantId, input.callId, context);
				const agent = await host.resolveAgent(convId, context);
				const tool = input.unoffered ? undefined : agent.tools.find((t) => t.name === call.name);
				const env = await host.env({ conversationId: convId, agent }, context);
				const idempotencyKey = `${actCtx.runId}:${actCtx.stepKey}:blocked`;

				const reject = async (rawResult: ToolExecutionResult) => {
					const prepared = await prepareToolResult({
						host,
						conversationId: convId,
						runId: actCtx.runId,
						signal: actCtx.signal,
						env,
						call,
						tool,
						result: rawResult,
						nested: false,
						context,
					});
					const entryId = await commitToolResultEntry(host, convId, call, prepared, idempotencyKey, context, {
						doneMemoScopeKey,
					});
					return blocked(entryId, prepared.control);
				};

				if (!tool) {
					return reject(runtimeToolError("tool_unavailable", `Tool ${call.name} is not available`));
				}

				const checked = validateAndPrepareArgs(tool, call);
				if (!checked.ok) {
					return reject(runtimeToolError("invalid_arguments", checked.message));
				}

				const decision = await runToolGate({
					host,
					agent,
					tool,
					call: { type: "toolCall", id: call.id, name: call.name, arguments: checked.args },
					hookApi: host.makeHookApi(convId, actCtx.runId, actCtx.signal, env, input.wake),
					context,
					signal: actCtx.signal,
				});
				if (decision.kind === "blocked") return reject(decision.result);
				if (decision.kind === "allow") return decision;

				const recheckKey = input.recheckKey;
				if (host.wakeGate && recheckKey !== undefined) {
					await host.store.updateState<PendingGate[]>(
						convId,
						PENDING_GATES_STATE,
						(current) => [...(current ?? []), { runId: actCtx.runId, callId: input.callId, key: recheckKey }],
						{ forkPolicy: "initial" },
						context,
					);
					if (gateSnapshot !== host.registry.snapshot()) await host.wakeGate(actCtx.runId, recheckKey);
				}
				return {
					kind: "sleep",
					...(host.wakeGate && recheckKey !== undefined ? { recheckKey } : {}),
					...decision.gate.sleep,
				};
			}),

		"tool.exec": async (input, actCtx) =>
			runToolStep(host, "tool.exec", actCtx, input.conversationId, async (context, convId) => {
				const assistantId = parseEntryId(input.assistantEntryId);
				const doneMemoScopeKey = resultKey(actCtx.runId, actCtx.stepKey);
				const previousDone = await readResult(doneMemoScopeKey, context);
				const execRound = /:exec:(\d+)$/.exec(actCtx.stepKey);
				const memoStepKey = execRound ? `${actCtx.stepKey.slice(0, execRound.index)}:exec:0` : actCtx.stepKey;
				if (previousDone && previousDone.kind !== "done")
					actCtx.restoreChildHandoffs?.(await nestedRunIds(host, convId, actCtx.runId, memoStepKey, context));
				if (previousDone) return previousDone;

				const call = await findToolCall(host, convId, assistantId, input.callId, context);
				const agent = await host.resolveAgent(convId, context);
				const tool = input.unoffered ? undefined : agent.tools.find((t) => t.name === call.name);
				const idempotencyKey = `${actCtx.runId}:${actCtx.stepKey}`;

				const legacyStepKeys = execRound
					? Array.from(
							{ length: Number(execRound[1]) },
							(_, index) => `${actCtx.stepKey.slice(0, execRound.index)}:exec:${Number(execRound[1]) - index}`,
						)
					: [];
				// Old claims have no identity memo. Reuse the old key only for that same admission.
				if (
					tool &&
					needsCallIdentity in tool &&
					!input.wake &&
					(!(await toolStepStarted(host.store, "tool", actCtx.runId, memoStepKey, context)) ||
						(await delegationPredatesCall(host.store, convId, actCtx.runId, call.id, assistantId, context)))
				) {
					await host.store.putMemo(
						toolMemoKey(actCtx.runId, memoStepKey, CALL_IDENTITY),
						`entry:${assistantId}:${encodeURIComponent(call.id)}`,
						{ ifAbsent: true },
						context,
					);
				}
				const decision = await claimToolStep(host.store, "tool", actCtx, tool, context);
				if ("code" in decision) {
					await cancelNestedRuns(host, convId, actCtx.runId, memoStepKey, context);
					if (decision.code === "interrupted" && input.wake !== undefined && tool?.cancel) {
						await runToolCancel({
							host,
							conversationId: convId,
							activity: actCtx,
							call,
							tool,
							args: copyArguments(input.args),
							...(input.checkpoint === undefined ? {} : { checkpoint: input.checkpoint }),
							context,
						});
					}
					const env = await host.env({ conversationId: convId, agent }, context);
					const result =
						decision.code === "tool_unavailable"
							? runtimeToolError(decision.code, `Tool ${call.name} is not available`)
							: await buildInterruptedToolResult(
									host,
									convId,
									actCtx.runId,
									toolProgressKeyForStep(actCtx.stepKey),
									call.name,
									context,
									{ ...decision, retain: resolveOutputLimits(tool).retain },
								);
					const prepared = await prepareToolResult({
						host,
						conversationId: convId,
						runId: actCtx.runId,
						signal: actCtx.signal,
						env,
						call,
						tool,
						result,
						skipAfterTool: decision.code === "restart_limit",
						nested: false,
						context,
					});
					const entryId = await commitToolResultEntry(host, convId, call, prepared, idempotencyKey, context, {
						doneMemoScopeKey,
					});
					return (
						(await readResult(doneMemoScopeKey, context)) ?? {
							kind: "done",
							entryId,
							isError: prepared.isError === true,
							...(prepared.control === undefined ? {} : { control: prepared.control }),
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
					tool: decision.tool,
					args: copyArguments(input.args),
					nested: false,
					emitProgress: true,
					...(input.checkpoint === undefined ? {} : { checkpoint: input.checkpoint }),
					...(input.wake === undefined ? {} : { wake: input.wake }),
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
						doneMemoScopeKey,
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
					doneMemoScopeKey,
					durationMs: outcome.durationMs,
					execution: { assistantEntryId: assistantId, runId: actCtx.runId },
				});

				return (
					(await readResult(doneMemoScopeKey, context)) ?? {
						kind: "done",
						entryId,
						isError: finalResult.isError === true,
						...(finalResult.control === undefined ? {} : { control: finalResult.control }),
					}
				);
			}),

		"tool.cancel": async (input, actCtx) =>
			host.withStepSpan("tool.cancel", actCtx, async (context) => {
				const doneMemoScopeKey = resultKey(actCtx.runId, actCtx.stepKey);
				if ((await readResult(doneMemoScopeKey, context))?.kind === "done") return null;
				const convId = parseConversationId(input.conversationId);
				const assistantId = parseEntryId(input.assistantEntryId);
				await clearPendingGates(host, convId, actCtx.runId, context, input.callId);
				const toolPrefix = actCtx.stepKey.replace(/:cancel:\d+$/, ":exec:0");
				await cancelNestedRuns(host, convId, actCtx.runId, toolPrefix, context);
				const execStep = /:cancel:(\d+)$/.test(actCtx.stepKey)
					? actCtx.stepKey.replace(/:cancel:(\d+)$/, ":exec:$1")
					: undefined;
				const doneMemo =
					execStep === undefined ? undefined : await readResult(resultKey(actCtx.runId, execStep), context);
				const executing = input.onlyIfParked && !doneMemo;
				if (doneMemo?.kind === "done" || (executing && execStep === toolPrefix)) return null;
				const checkpoint = doneMemo ? doneMemo.checkpoint : input.checkpoint;
				const call = await findToolCall(host, convId, assistantId, input.callId, context);
				const agent = await host.resolveAgent(convId, context);
				const tool = agent.tools.find((t) => t.name === call.name);
				if (execStep !== undefined && tool?.cancel) {
					await runToolCancel({
						host,
						conversationId: convId,
						activity: actCtx,
						call,
						tool,
						args: copyArguments(input.args),
						...(checkpoint === undefined ? {} : { checkpoint }),
						context,
					});
				}
				// A wake still owns the previous park. Turn cleanup records the interrupted attempt's partial output.
				if (executing) return null;
				await commitToolResultEntry(
					host,
					convId,
					call,
					runtimeToolError("aborted", `Tool ${call.name} was aborted`),
					`${actCtx.runId}:${actCtx.stepKey}:aborted`,
					context,
					{ doneMemoScopeKey },
				);
				return null;
			}),

		"tool.afterTools": async (input, actCtx) =>
			host.withStepSpan("tool.afterTools", actCtx, async (context) => {
				const convId = parseConversationId(input.conversationId);
				const agent = await host.resolveAgent(convId, context);
				const env = await host.env({ conversationId: convId, agent }, context);

				const results: NestedToolExecutionResult[] = [];
				for (const rawId of input.toolResultEntryIds) {
					const entry = await host.store.getEntry(convId, parseEntryId(rawId), context);
					const msg = entry?.model?.find((m): m is ToolResultMessage => m.role === "toolResult");
					if (!msg) continue;
					results.push({
						callId: msg.toolCallId,
						output: msg.content,
						isError: msg.isError,
						...(msg.details === undefined ? {} : { details: copyJson(msg.details) }),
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
							createWorkflowHookApi(host, convId, env, actCtx, extension),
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

				const result = { terminate: mergedControl.terminate, handoffApplied };
				if (result.terminate) return result;
				const current = await host.store.getState<AgentState>(convId, AGENT_STATE_NS, undefined, context);
				return { ...result, maxTurns: current?.maxTurns ?? null };
			}),
	};
}
