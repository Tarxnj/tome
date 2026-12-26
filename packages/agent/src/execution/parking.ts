import { waitForAnyChild } from "./child-runs.ts";
import { withCleanup } from "./cleanup.ts";
import { NESTED_TOOL_WORKFLOW, type AgentActivityMap, type ToolWakePayload } from "./workflow-steps.ts";
import type { SignalSubscription, WorkflowContext } from "@tome/core/engine";
import type { ToolPark } from "../tools/tool-execution.ts";

export async function waitForSignalOrSleep(
	wf: WorkflowContext<AgentActivityMap>,
	stepKey: string,
	subscriptions: readonly SignalSubscription[] | undefined,
	until: number | undefined,
): Promise<ToolWakePayload> {
	if (subscriptions && subscriptions.length > 0) {
		const buffered = await wf.step(
			`${stepKey}:check`,
			"signal.checkBuffered",
			{ runId: wf.runId, subscriptions },
			{ retry: { maxAttempts: 1 } },
		);
		if (buffered) return buffered;
		return wf.waitForSignal(stepKey, subscriptions, until === undefined ? undefined : { deadlineMs: until });
	}
	if (until !== undefined) await wf.sleepUntil(stepKey, until);
	return { kind: "timeout" };
}

export async function waitForToolPark(
	wf: WorkflowContext<AgentActivityMap>,
	parkStepKey: string,
	waitStepKey: string,
	park: ToolPark,
): Promise<ToolWakePayload> {
	if (park.kind === "sleep") return waitForSignalOrSleep(wf, parkStepKey, park.signals, park.until);
	if (park.runIds.length === 0) return { kind: "children", outcomes: [] };
	const convert = (runId: string, outcome: Awaited<ReturnType<typeof wf.waitForChild>>) =>
		outcome.status === "completed"
			? { runId, status: "completed", value: outcome.value }
			: outcome.status === "failed"
				? { runId, status: "failed", error: outcome.error.message }
				: { runId, status: "cancelled" };
	if (park.policy === "any") {
		const timer =
			park.until === undefined
				? undefined
				: await wf.startChild(`${waitStepKey}:deadline`, {
						runId: `deadline:${JSON.stringify([wf.runId, waitStepKey])}`,
						workflow: NESTED_TOOL_WORKFLOW,
						input: { deadline: park.until },
						parentClosePolicy: "cancel",
					});
		const winner = await waitForAnyChild(wf, waitStepKey, timer ? [...park.runIds, timer.runId] : park.runIds);
		if (timer && winner.runId !== timer.runId) {
			await wf.step(
				`${waitStepKey}:disarm`,
				"tool.cancelRuns",
				{ runIds: [timer.runId], reason: "Nested call resumed" },
				{ retry: { maxAttempts: 1 } },
			);
			await wf.waitForChild(`${waitStepKey}:drain-clock`, timer.runId);
		}
		const outcomes = [convert(winner.runId, winner.outcome)];
		if (park.cancelRemaining === true) {
			const remaining = park.runIds.filter((runId) => runId !== winner.runId);
			if (remaining.length > 0) {
				await withCleanup(wf, async (cleanup) => {
					await cleanup.step(
						`${waitStepKey}:any:cancel`,
						"tool.cancelRuns",
						{ runIds: remaining, reason: "Sibling task won race" },
						{ retry: { maxAttempts: 1 } },
					);
					await Promise.all(
						remaining.map((runId, index) => cleanup.waitForChild(`${waitStepKey}:any:drain:${index}`, runId)),
					);
				});
			}
		}
		if (timer && winner.runId === timer.runId) {
			if (winner.outcome.status !== "completed") throw new Error("Tool deadline did not complete");
			return { kind: "timeout" };
		}
		return { kind: "children", outcomes };
	}
	if (park.policy === "failFast") {
		type ChildOutcomeItem = Extract<ToolWakePayload, { readonly kind: "children" }>["outcomes"][number];
		const outcomes: ChildOutcomeItem[] = [];
		let pending = [...park.runIds];
		for (let index = 0; pending.length > 0; index++) {
			const selected = await waitForAnyChild(wf, `${waitStepKey}:failFast:${index}`, pending);
			const converted = convert(selected.runId, selected.outcome);
			if (!wf.waitForAnyChild) {
				const expected: ToolWakePayload = { kind: "children", outcomes: [converted] };
				const wake = await wf.step(`${waitStepKey}:failFast:pick:${index}`, "tool.joinWake", expected, {
					retry: { maxAttempts: 1 },
				});
				const pick = wake.kind === "children" && wake.outcomes.length === 1 ? wake.outcomes[0] : undefined;
				if (pick?.runId !== converted.runId || pick.status !== converted.status)
					throw new Error("Invalid child result for the selected run.");
			}
			outcomes.push(converted);
			pending = pending.filter((runId) => runId !== converted.runId);
			if (converted.status !== "completed") {
				if (pending.length > 0 && park.cancelRemaining === true) {
					const toCancel = [...pending];
					await withCleanup(wf, async (cleanup) => {
						await cleanup.step(
							`${waitStepKey}:failFast:cancel`,
							"tool.cancelRuns",
							{ runIds: toCancel, reason: "Sibling task did not complete (failFast)" },
							{ retry: { maxAttempts: 1 } },
						);
						const drained = await Promise.all(
							toCancel.map((runId, i) =>
								cleanup
									.waitForChild(`${waitStepKey}:failFast:drain:${i}`, runId)
									.then((out) => convert(runId, out)),
							),
						);
						outcomes.push(...drained);
					});
				}
				break;
			}
		}
		return { kind: "children", outcomes };
	}
	const waiters = park.runIds.map((runId, index) =>
		wf.waitForChild(`${waitStepKey}:${index}`, runId).then((outcome) => convert(runId, outcome)),
	);
	return { kind: "children", outcomes: await Promise.all(waiters) };
}
