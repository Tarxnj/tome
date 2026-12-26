import { withCleanup } from "./cleanup.ts";
import { isEngineInterruption } from "./interruption.ts";
import type {
	ChildRunHandle,
	ChildRunSelection,
	EngineJsonValue,
	RunOutcome,
	WorkflowContext,
} from "@tome/core/engine";

/** Wait for one child to finish and return its ID together with the outcome. */
export function waitForAnyChild<R extends EngineJsonValue = EngineJsonValue>(
	ctx: Pick<WorkflowContext, "waitForChild" | "waitForAnyChild">,
	stepKey: string,
	runIds: readonly string[],
): Promise<ChildRunSelection<R>> {
	if (runIds.length === 0) return Promise.reject(new Error("waitForAnyChild requires at least one run"));
	if (ctx.waitForAnyChild) {
		const requested = Object.freeze([...runIds]);
		return ctx.waitForAnyChild<R>(stepKey, requested).then((selection) => {
			if (!requested.includes(selection.runId)) throw new TypeError("Invalid child selection");
			return selection;
		});
	}
	const waiters = runIds.map((runId, index) =>
		ctx.waitForChild<R>(`${stepKey}:${index}`, runId).then((outcome) => ({ runId, outcome })),
	);
	return Promise.race(waiters);
}

/** Joins an explicitly owned group. Cancellation drains the group before propagating. */
export async function joinChildren<R extends EngineJsonValue = EngineJsonValue>(
	ctx: WorkflowContext,
	stepKey: string,
	children: readonly ChildRunHandle<R>[],
	options: { readonly policy?: "allSettled" | "failFast" } = {},
): Promise<readonly RunOutcome<R>[]> {
	const drain = (
		scope: WorkflowContext,
		phase: "main" | "failfast" | "cancel",
		entries: readonly { readonly child: ChildRunHandle<R>; readonly index: number }[] = children.map(
			(child, index) => ({
				child,
				index,
			}),
		),
	) =>
		Promise.all(
			entries.map(({ child, index }) =>
				scope.waitForChild<R>(
					phase === "main" ? `${stepKey}:drain:${index}` : `${stepKey}:drain:${phase}:${index}`,
					child.runId,
				),
			),
		);
	const cancelAndDrain = async (scope: WorkflowContext, phase: "failfast" | "cancel", reason: string) => {
		const results = await Promise.allSettled(
			children.map(async (child, index) => {
				await child.cancel(reason);
				return { child, index };
			}),
		);
		const cancelled: { readonly child: ChildRunHandle<R>; readonly index: number }[] = [];
		const errors: unknown[] = [];
		for (const res of results) {
			if (res.status === "fulfilled") cancelled.push(res.value);
			else errors.push(res.reason);
		}
		const interruption = errors.find(isEngineInterruption);
		if (interruption !== undefined) throw interruption;
		const outcomes = cancelled.length > 0 ? await drain(scope, phase, cancelled) : [];
		if (errors.length === 1) throw errors[0];
		if (errors.length > 1) throw new AggregateError(errors, "Failed to cancel child runs");
		return outcomes;
	};
	let failFastTriggered = false;
	try {
		if (options.policy === "failFast") {
			let pending = children.map((child) => child.runId);
			for (let index = 0; pending.length > 0; index++) {
				const selected = await waitForAnyChild<R>(ctx, `${stepKey}:next:${index}`, pending);
				if (selected.outcome.status !== "completed") {
					failFastTriggered = true;
					break;
				}
				pending = pending.filter((runId) => runId !== selected.runId);
			}
		}
		if (!failFastTriggered) {
			return await drain(ctx, "main");
		}
	} catch (error) {
		if (isEngineInterruption(error)) throw error;
		await withCleanup(ctx, (cleanup) => cancelAndDrain(cleanup, "cancel", "Joining run ended"));
		throw error;
	}
	return await withCleanup(ctx, (cleanup) => cancelAndDrain(cleanup, "failfast", "Sibling run did not complete"));
}
