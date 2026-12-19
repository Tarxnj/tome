import { withCleanup } from "../execution/cleanup.ts";
import { isEngineControlError } from "../execution/interruption.ts";
import type { EngineJsonValue, WorkflowContext, WorkflowDefinition } from "@tome/core/engine";
import {
	GATE_RECHECK_SIGNAL,
	AGENT_LOOP_ID,
	CONTEXT_COMPACTION_ID,
	type AgentActivityMap,
	type AgentLoopInput,
	type AgentLoopOutput,
	type AfterToolsResult,
	type CallModelResult,
	type ContextCompactionInput,
	type ContextCompactionOutput,
	type PlannedToolCall,
	type ToolWakePayload,
} from "../execution/workflow-steps.ts";
import { waitForSignalOrSleep, waitForToolPark } from "../execution/parking.ts";

type Settlement = Parameters<AgentActivityMap["turn.settleRun"]>[0];
type TurnOutcome = Pick<
	Settlement,
	"status" | "answerEntryId" | "reason" | "error" | "afterFailedRun" | "continuation"
> & {
	readonly stepKey?: string;
	readonly fillPendingTools?: boolean;
};

type ToolExecutionOutcome = {
	readonly callId: string;
	readonly entryId: number;
	readonly control?: {
		readonly addTools?: readonly string[];
		readonly terminate?: boolean;
		readonly handoff?: string;
	};
};

async function runSingleTool(
	wf: WorkflowContext<AgentActivityMap>,
	conversationId: number,
	turn: number,
	assistantEntryId: number,
	call: PlannedToolCall,
): Promise<ToolExecutionOutcome> {
	const prefix = `turn:${turn}:tool:${call.callId}`;
	let approvedArgs: EngineJsonValue = {};

	let gateWake: ToolWakePayload | undefined;
	for (let gateRound = 0; ; gateRound++) {
		const gate = await wf.step(
			`${prefix}:gate:${gateRound}`,
			"tool.gate",
			{
				conversationId,
				assistantEntryId,
				callId: call.callId,
				recheckKey: `${prefix}:gate-wait:${gateRound}`,
				...(call.unoffered ? { unoffered: true } : {}),
				...(gateWake === undefined ? {} : { wake: gateWake }),
			},
			{ retry: { maxAttempts: 1 } },
		);
		if (gate.kind === "blocked") {
			return { callId: call.callId, entryId: gate.entryId };
		}
		if (gate.kind === "allow") {
			approvedArgs = gate.args;
			break;
		}
		gateWake = await waitForSignalOrSleep(
			wf,
			`${prefix}:gate-wait:${gateRound}`,
			gate.recheckKey === undefined
				? gate.signals
				: [...(gate.signals ?? []), { signal: GATE_RECHECK_SIGNAL, key: gate.recheckKey }],
			gate.until,
		);
		if (gateWake.kind === "signal" && gateWake.signal === GATE_RECHECK_SIGNAL) {
			gateWake =
				gate.until !== undefined && (await wf.now(`${prefix}:gate-recheck-at:${gateRound}`)) >= gate.until
					? { kind: "timeout" }
					: undefined;
		}
	}

	let checkpoint: EngineJsonValue | undefined;
	let wake: ToolWakePayload | undefined;

	for (let execRound = 0; ; execRound++) {
		const res = await wf.step(
			`${prefix}:exec:${execRound}`,
			"tool.exec",
			{
				conversationId,
				assistantEntryId,
				callId: call.callId,
				args: approvedArgs,
				...(call.unoffered ? { unoffered: true } : {}),
				...(checkpoint === undefined ? {} : { checkpoint }),
				...(wake === undefined ? {} : { wake }),
			},
			{ retry: { maxAttempts: 1 } },
		);
		if (res.kind === "done") {
			return {
				callId: call.callId,
				entryId: res.entryId,
				...(res.control === undefined ? {} : { control: res.control }),
			};
		}
		checkpoint = res.checkpoint;
		try {
			wake = await waitForToolPark(
				wf,
				`${prefix}:park:${execRound}`,
				`${prefix}:wait:${execRound}`,
				res.kind === "park_sleep"
					? {
							kind: "sleep",
							...(res.until === undefined ? {} : { until: res.until }),
							...(res.signals === undefined ? {} : { signals: res.signals }),
						}
					: {
							kind: "wait",
							runIds: res.runIds,
							...(res.until === undefined ? {} : { until: res.until }),
							policy: res.policy,
							...(res.cancelRemaining === undefined ? {} : { cancelRemaining: res.cancelRemaining }),
						},
			);
		} catch (error) {
			if (isEngineControlError(error)) {
				throw error;
			}
			if (wf.signal.aborted) {
				await withCleanup(wf, async (wf) => {
					await wf.step(
						`${prefix}:cancel:${execRound}`,
						"tool.cancel",
						{
							conversationId,
							assistantEntryId,
							callId: call.callId,
							args: approvedArgs,
							...(checkpoint === undefined ? {} : { checkpoint }),
						},
						{ retry: { maxAttempts: 1 } },
					);
				});
			}
			throw error;
		}
	}
}

export const agentLoop: WorkflowDefinition<AgentLoopInput, AgentLoopOutput, AgentActivityMap> = {
	name: AGENT_LOOP_ID,
	version: 1,
	async run(wf: WorkflowContext<AgentActivityMap>, input: AgentLoopInput): Promise<AgentLoopOutput> {
		const conversationId = input.conversationId;
		const legacyAnswerBoundary = input.answerBoundaryVersion === undefined;
		let turns = 0;
		let turnsSinceBoundary = 0;
		let lastAfterFailedRun: "keep" | "drain" | "withdraw" = "keep";
		let lastAssistantEntryId: number | undefined;
		let activeDeferred:
			| { readonly modelProvider: string; readonly modelId: string; readonly handle: EngineJsonValue }
			| undefined;
		const completedCallIds = new Set<string>();
		let settlingOrSettled = false;

		const settleAndChain = async (
			params: TurnOutcome,
		): Promise<AgentLoopOutput & { readonly continueTurn?: true }> => {
			settlingOrSettled = true;
			const key = params.stepKey ?? "settle";
			const completion: Settlement = {
				conversationId,
				status: params.status,
				...(params.answerEntryId === undefined ? {} : { answerEntryId: params.answerEntryId }),
				...(params.reason === undefined ? {} : { reason: params.reason }),
				...(params.error === undefined ? {} : { error: params.error }),
				afterFailedRun: params.afterFailedRun,
				...(params.continuation === undefined ? {} : { continuation: params.continuation }),
				turns,
				...(params.fillPendingTools && lastAssistantEntryId !== undefined
					? { assistantEntryId: lastAssistantEntryId, completedCallIds: [...completedCallIds] }
					: {}),
			};
			let settled = await withCleanup(wf, (wf) =>
				wf.step(key, "turn.settleRun", completion, { retry: { maxAttempts: 1 } }),
			);
			if (settled.continued) {
				settlingOrSettled = false;
				return { status: "done", turns, continueTurn: true };
			}
			let afterRunError: unknown;
			if (settled.afterRun) {
				try {
					await wf.step(`${key}:after-run`, "turn.afterRun", completion, { retry: { maxAttempts: 1 } });
				} catch (error) {
					if (isEngineControlError(error) || wf.signal.aborted) throw error;
					afterRunError = error ?? new Error("After-run activity failed without a reason");
				}
				settled = await withCleanup(wf, (wf) =>
					wf.step(`${key}:finish`, "turn.finishRun", completion, { retry: { maxAttempts: 1 } }),
				);
			}
			await withCleanup(wf, async (wf) => {
				if (settled.nextRunId !== undefined) {
					await wf.startChild(`${key}:chain-next`, {
						runId: settled.nextRunId,
						workflow: AGENT_LOOP_ID,
						concurrencyKey: `conversation:${conversationId}`,
						input: { conversationId, ...(legacyAnswerBoundary ? {} : { answerBoundaryVersion: 2 }) },
						parentClosePolicy: "abandon",
					});
				}
			});
			if (afterRunError !== undefined) throw afterRunError;
			return {
				status: params.status,
				...(params.answerEntryId === undefined ? {} : { answerEntryId: params.answerEntryId }),
				...(params.reason === undefined ? {} : { reason: params.reason }),
				...(params.error === undefined ? {} : { error: params.error }),
				turns,
			};
		};

		const prepareTurn = async (turn: number, key: string, alreadyCompacted: boolean) => {
			const result = await wf.step(
				key,
				"turn.prepare",
				{ conversationId, turn, turnCount: turnsSinceBoundary, alreadyCompacted },
				{ retry: { maxAttempts: 1 } },
			);
			if (result.kind === "stop" && result.superseded)
				return { status: "unanswered", reason: "interrupted", turns } as const;
			lastAfterFailedRun = result.afterFailedRun;
			if (result.kind === "ready") return result;
			return settleAndChain({
				status: "unanswered",
				reason: result.reason,
				error: result.error,
				afterFailedRun: result.afterFailedRun,
			});
		};

		try {
			for (let turn = 0; ; turn++) {
				let compactedThisTurn = false;
				let prepared = await prepareTurn(turn, `turn:${turn}:prepare`, false);
				if ("status" in prepared) return prepared;

				if (prepared.compaction === "blocking") {
					const compactHandle = await wf.startChild<ContextCompactionInput, ContextCompactionOutput>(
						`turn:${turn}:compact-blocking`,
						{
							runId: `${wf.runId}:compact:${turn}`,
							workflow: CONTEXT_COMPACTION_ID,
							concurrencyKey: `conversation:${conversationId}:compact`,
							input: { conversationId, reason: "threshold", blocking: true },
							parentClosePolicy: "cancel",
						},
					);
					const compactOutcome = await compactHandle.result();
					if (compactOutcome.status !== "completed" || compactOutcome.value.status === "failed") {
						const errMsg =
							compactOutcome.status === "completed"
								? (compactOutcome.value.error ?? "Compaction failed")
								: compactOutcome.status === "failed"
									? compactOutcome.error.message
									: "Compaction cancelled";
						return await settleAndChain({
							status: "unanswered",
							reason: "failed",
							error: errMsg,
							afterFailedRun: prepared.afterFailedRun,
						});
					}
					compactedThisTurn = true;
					prepared = await prepareTurn(turn, `turn:${turn}:prepare-post-compact`, true);
					if ("status" in prepared) return prepared;
				} else if (prepared.compaction === "background") {
					await wf.startChild<ContextCompactionInput, ContextCompactionOutput>(`turn:${turn}:compact-bg`, {
						runId: `${wf.runId}:compact-bg:${turn}`,
						workflow: CONTEXT_COMPACTION_ID,
						concurrencyKey: `conversation:${conversationId}:compact`,
						input: { conversationId, reason: "threshold", blocking: false },
						parentClosePolicy: "abandon",
					});
				}

				let modelResult: CallModelResult;
				let overflowCompacted = compactedThisTurn;
				const maxRetries = prepared.retry.enabled ? prepared.retry.maxRetries : 0;
				let retryCount = 0;

				for (let callIndex = 1; ; callIndex++) {
					let res = await wf.step(
						`turn:${turn}:model:${callIndex}`,
						"turn.callModel",
						{
							conversationId,
							cutoffEntryId: prepared.cutoffEntryId,
							modelProvider: prepared.modelProvider,
							modelId: prepared.modelId,
							attempt: retryCount + 1,
						},
						{ retry: { maxAttempts: 1 } },
					);

					let pollCount = 0;
					while (res.kind === "deferred") {
						activeDeferred = {
							modelProvider: res.modelProvider,
							modelId: res.modelId,
							handle: res.handle,
						};
						const nowMs = await wf.now(`turn:${turn}:poll-now:${callIndex}:${pollCount}`);
						await wf.sleepUntil(`turn:${turn}:poll-sleep:${callIndex}:${pollCount}`, nowMs + res.pollAfterMs);
						res = await wf.step(
							`turn:${turn}:poll:${callIndex}:${pollCount}`,
							"turn.pollDeferred",
							{
								conversationId,
								cutoffEntryId: prepared.cutoffEntryId,
								modelProvider: res.modelProvider,
								modelId: res.modelId,
								handle: res.handle,
								attempt: retryCount + 1,
								...(res.offeredNames === undefined ? {} : { offeredNames: res.offeredNames }),
							},
							{ retry: { maxAttempts: 1 } },
						);
						pollCount++;
					}
					activeDeferred = undefined;

					if (res.kind === "overflow" && !overflowCompacted && prepared.overflowCompactionEnabled) {
						overflowCompacted = true;
						const overflowHandle = await wf.startChild<ContextCompactionInput, ContextCompactionOutput>(
							`turn:${turn}:compact-overflow:${callIndex}`,
							{
								runId: `${wf.runId}:compact-overflow:${turn}:${callIndex}`,
								workflow: CONTEXT_COMPACTION_ID,
								concurrencyKey: `conversation:${conversationId}:compact`,
								input: { conversationId, reason: "overflow", blocking: true },
								parentClosePolicy: "cancel",
							},
						);
						const compactOutcome = await overflowHandle.result();
						if (compactOutcome.status === "completed" && compactOutcome.value.status === "compacted") {
							prepared = await prepareTurn(turn, `turn:${turn}:prepare-overflow:${callIndex}`, true);
							if ("status" in prepared) return prepared;
							continue;
						}
					}

					if (res.kind === "retryable_error" && retryCount < maxRetries) {
						retryCount++;
						await wf.sleepUntil(`turn:${turn}:retry-sleep:${callIndex}`, res.retryAt);
						continue;
					}

					modelResult = res;
					break;
				}

				if (modelResult.kind !== "ok") {
					return await settleAndChain({
						status: "unanswered",
						reason: "failed",
						error: modelResult.error,
						afterFailedRun: prepared.afterFailedRun,
					});
				}

				turns++;
				turnsSinceBoundary++;
				lastAssistantEntryId = modelResult.toolCalls.length > 0 ? modelResult.assistantEntryId : undefined;
				completedCallIds.clear();

				let afterTools: AfterToolsResult | undefined;
				if (modelResult.toolCalls.length > 0) {
					const outcomes: ToolExecutionOutcome[] = [];
					const allParallel =
						prepared.toolExecution === "parallel" &&
						modelResult.toolCalls.every((c) => c.executionMode === "parallel");

					if (allParallel) {
						const settledResults = await Promise.allSettled(
							modelResult.toolCalls.map((call) =>
								runSingleTool(wf, conversationId, turn, modelResult.assistantEntryId, call),
							),
						);
						let engineError: unknown;
						let hasEngineError = false;
						let firstError: unknown;
						let hasError = false;
						for (const res of settledResults) {
							if (res.status === "fulfilled") {
								completedCallIds.add(res.value.callId);
								outcomes.push(res.value);
							} else {
								if (!hasEngineError && isEngineControlError(res.reason)) {
									hasEngineError = true;
									engineError = res.reason;
								}
								if (!hasError) {
									hasError = true;
									firstError = res.reason;
								}
							}
						}
						if (hasEngineError) throw engineError;
						if (hasError) throw firstError;
					} else {
						for (const call of modelResult.toolCalls) {
							const item = await runSingleTool(wf, conversationId, turn, modelResult.assistantEntryId, call);
							completedCallIds.add(item.callId);
							outcomes.push(item);
						}
					}
					lastAssistantEntryId = undefined;

					const controls = outcomes
						.map((o) => o.control)
						.filter((c): c is NonNullable<ToolExecutionOutcome["control"]> => c !== undefined);

					afterTools = await wf.step(
						`turn:${turn}:after-tools`,
						"tool.afterTools",
						{
							conversationId,
							assistantEntryId: modelResult.assistantEntryId,
							toolResultEntryIds: outcomes.map((o) => o.entryId),
							controls,
						},
						{ retry: { maxAttempts: 1 } },
					);
				}

				const continueAfterTools = afterTools?.terminate === false;
				if (continueAfterTools && prepared.maxTurns !== undefined && turnsSinceBoundary >= prepared.maxTurns) {
					return await settleAndChain({
						status: "unanswered",
						reason: "turn_limit",
						error: `Reached turn limit (${prepared.maxTurns})`,
						afterFailedRun: prepared.afterFailedRun,
					});
				}

				if (continueAfterTools || (!afterTools && legacyAnswerBoundary)) {
					const boundary = await wf.step(
						continueAfterTools ? `turn:${turn}:drain-post-tools` : `turn:${turn}:drain-final`,
						"turn.drainBoundary",
						{
							conversationId,
							at: continueAfterTools ? "postTools" : "final",
							steeringMode: prepared.steeringMode,
							followUpMode: prepared.followUpMode,
						},
						{ retry: { maxAttempts: 1 } },
					);
					if (boundary.reset) {
						return await settleAndChain({
							status: "unanswered",
							reason: "reset",
							afterFailedRun: prepared.afterFailedRun,
						});
					}
					if (continueAfterTools) continue;
					if (boundary.placedCount > 0) {
						turnsSinceBoundary = 0;
						continue;
					}
				}

				let children = afterTools?.ownedSubagentRunIds;
				let continuation: TurnOutcome["continuation"];
				if (!afterTools) {
					const yielded = await wf.step(
						`turn:${turn}:on-yield`,
						"turn.onYield",
						{
							conversationId,
							assistantEntryId: modelResult.assistantEntryId,
							...(legacyAnswerBoundary ? {} : { deferContinuation: true }),
						},
						{ retry: { maxAttempts: 1 } },
					);
					if (yielded.continueTurn && yielded.continuation === undefined) {
						turnsSinceBoundary = 0;
						continue;
					}
					children = yielded.ownedSubagentRunIds;
					if (yielded.continueTurn) continuation = yielded.continuation;
				}
				if (children?.length) {
					await Promise.all(
						children.map((id, index) => wf.waitForChild(`turn:${turn}:owned-subagent:${index}`, id)),
					);
				}
				const completed = await settleAndChain({
					status: "done",
					...(legacyAnswerBoundary ? {} : { stepKey: `turn:${turn}:settle` }),
					answerEntryId: modelResult.assistantEntryId,
					afterFailedRun: prepared.afterFailedRun,
					...(continuation !== undefined ? { continuation } : {}),
				});
				if (completed.continueTurn) {
					turnsSinceBoundary = 0;
					continue;
				}
				return completed;
			}
		} catch (error) {
			if (isEngineControlError(error) || (settlingOrSettled && !wf.signal.aborted)) {
				throw error;
			}
			if (activeDeferred) {
				const pending = activeDeferred;
				activeDeferred = undefined;
				await withCleanup(wf, async (wf) => {
					try {
						await wf.step(
							"abort:cancel-deferred",
							"turn.cancelDeferred",
							{
								conversationId,
								modelProvider: pending.modelProvider,
								modelId: pending.modelId,
								handle: pending.handle,
							},
							{ retry: { maxAttempts: 2 } },
						);
					} catch (cancelError) {
						if (isEngineControlError(cancelError)) throw cancelError;
					}
				});
			}
			if (wf.signal.aborted) {
				await withCleanup(wf, async (wf) => {
					await wf.step(
						"abort:cleanup",
						"turn.abortCleanup",
						{
							conversationId,
							...(lastAssistantEntryId === undefined ? {} : { assistantEntryId: lastAssistantEntryId }),
							completedCallIds: [...completedCallIds],
							turns,
						},
						{ retry: { maxAttempts: 1 } },
					);
				});
			} else {
				const errMessage = error instanceof Error ? error.message : String(error);
				await settleAndChain({
					status: "unanswered",
					reason: "failed",
					error: errMessage,
					afterFailedRun: lastAfterFailedRun,
					stepKey: "error:settle",
					fillPendingTools: true,
				});
			}
			throw error;
		}
	},
};
