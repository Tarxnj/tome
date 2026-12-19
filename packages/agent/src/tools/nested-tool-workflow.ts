import { withCleanup } from "../execution/cleanup.ts";
import {
	GATE_RECHECK_SIGNAL,
	NESTED_TOOL_WORKFLOW,
	type NestedToolInput,
	type AgentActivityMap,
} from "../execution/workflow-steps.ts";
import type { JsonValue } from "@tome/core/json";
import { isEngineInterruption } from "../execution/interruption.ts";
import type { EngineJsonValue, WorkflowDefinition } from "@tome/core/engine";
import type { ToolWake } from "./tool-execution.ts";
import { waitForToolPark } from "../execution/parking.ts";

export const nestedToolWorkflow: WorkflowDefinition<
	NestedToolInput | { deadline: number },
	EngineJsonValue,
	AgentActivityMap
> = {
	name: NESTED_TOOL_WORKFLOW,
	version: 1,
	async run(wf, input) {
		if ("deadline" in input) {
			await wf.sleepUntil("deadline", input.deadline);
			return null;
		}
		let call = input.call;
		let gate = input.gate;
		let gateWake: ToolWake | undefined;
		let recheck = false;
		for (let round = 0; gate !== undefined; round++) {
			try {
				const result = await wf.step(
					`gate:${round}`,
					"tool.nestedGate",
					{
						...input,
						call,
						gate,
						recheckKey: `gate-park:${round}`,
						...(recheck ? { recheck: true as const } : {}),
						...(gateWake === undefined ? {} : { wake: gateWake }),
					},
					{ retry: { maxAttempts: 1 } },
				);
				if (result.kind === "blocked")
					return {
						result: result.result,
						retained: { text: "", droppedBytes: 0, droppedLines: 0 },
						diagnostics: [],
						durationMs: 0,
					} as unknown as EngineJsonValue;
				call = { ...call, arguments: result.args };
				if (result.kind === "allow") break;
				gate = result.gate;
				gateWake = (await waitForToolPark(wf, `gate-park:${round}`, `gate-wait:${round}`, {
					kind: "sleep",
					...gate.sleep,
					...(result.recheckKey === undefined
						? {}
						: {
								signals: [
									...(gate.sleep.signals ?? []),
									{ signal: GATE_RECHECK_SIGNAL, key: result.recheckKey },
								],
							}),
				})) as ToolWake;
				recheck = gateWake.kind === "signal" && gateWake.signal === GATE_RECHECK_SIGNAL;
				if (recheck)
					gateWake =
						gate.sleep.until !== undefined && (await wf.now(`gate-recheck-at:${round}`)) >= gate.sleep.until
							? { kind: "timeout" }
							: undefined;
			} catch (error) {
				if (isEngineInterruption(error)) throw error;
				if (wf.signal.aborted)
					await withCleanup(wf, (wf) =>
						wf.step(
							`cancel:gate:${round}`,
							"tool.nestedCancel",
							{ ...input, gateOnly: true },
							{ retry: { maxAttempts: 1 } },
						),
					);
				throw error;
			}
		}
		let checkpoint: JsonValue | undefined;
		let wake: ToolWake | undefined;
		for (let round = 0; ; round++) {
			try {
				const result = await wf.step(
					`exec:${round}`,
					"tool.nestedExec",
					{
						...input,
						call,
						...(checkpoint === undefined ? {} : { checkpoint }),
						...(wake === undefined ? {} : { wake }),
					},
					{ retry: { maxAttempts: 1 } },
				);
				if (result.kind === "done") return result.value as unknown as EngineJsonValue;
				checkpoint = result.park.checkpoint;
				wake = (await waitForToolPark(wf, `park:${round}`, `wait:${round}`, result.park)) as ToolWake;
			} catch (error) {
				if (isEngineInterruption(error)) throw error;
				if (wf.signal.aborted) {
					await withCleanup(wf, (wf) =>
						wf.step(
							`cancel:${round}`,
							"tool.nestedCancel",
							{ ...input, call, ...(checkpoint === undefined ? {} : { checkpoint }) },
							{ retry: { maxAttempts: 1 } },
						),
					);
				}
				throw error;
			}
		}
	},
};
