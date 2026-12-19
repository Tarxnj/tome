import { Type } from "typebox";
import { defineSignal, type ChildRunHandle, type DurableEngine, type WorkflowContext } from "@tome/agent";

export async function checkTypedWaits(
	engine: DurableEngine,
	workflow: WorkflowContext,
	order: ChildRunHandle<{ total: number }>,
) {
	const receipt = await engine.waitForRun(order.runId);
	if (receipt.status === "completed") {
		const total: number = receipt.value.total;
		void total;
	}
	// @ts-expect-error A known order cannot return a URL.
	await workflow.waitForChild<{ url: string }>("order", order.runId);
	// @ts-expect-error A typed run ID carries its original result on lookup.
	await engine.waitForRun<string>(order.runId);
	await engine.waitForRun<string>("external-run");
	const paid = defineSignal({ name: "paid", schema: Type.Object({ amount: Type.Number() }) });
	const wake = await workflow.waitForSignal("pay", [paid.key("invoice")]);
	if (wake.kind === "signal") {
		const amount: number = wake.value.amount;
		void amount;
	}
	// @ts-expect-error A payment key carries an amount, not a boolean.
	await workflow.waitForSignal<boolean>("pay", [paid.key("invoice")]);
}
