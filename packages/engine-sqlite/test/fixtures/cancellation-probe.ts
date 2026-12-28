import type { WorkflowDefinition } from "@tome/core/engine";

export function cancellationProbe(name: string) {
	const entered = Promise.withResolvers<void>();
	const cleaning = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	const workflow: WorkflowDefinition = {
		name,
		async run(wf) {
			try {
				await wf.step("entered", "entered", null);
				await wf.waitForSignal("hold", [{ signal: "hold", key: "hold" }]);
				return null;
			} catch (error) {
				if (wf.signal.aborted) await wf.nonCancellable(() => wf.step("cleanup", "cleanup", null));
				throw error;
			}
		},
	};
	return {
		workflow,
		activities: {
			async entered() {
				entered.resolve();
				return null;
			},
			async cleanup() {
				cleaning.resolve();
				await finish.promise;
				return null;
			},
		},
		entered: entered.promise,
		cleaning: cleaning.promise,
		finish: finish.resolve,
	};
}
