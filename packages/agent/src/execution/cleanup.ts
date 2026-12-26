import type { ActivityMap, WorkflowContext } from "@tome/core/engine";

/** Older plugins retain their own callback-scope semantics. */
export function withCleanup<A extends ActivityMap, T>(
	ctx: WorkflowContext<A>,
	body: (scope: WorkflowContext<A>) => Promise<T>,
): Promise<T> {
	return ctx.withCleanup ? ctx.withCleanup(body) : ctx.nonCancellable(() => body(ctx));
}
