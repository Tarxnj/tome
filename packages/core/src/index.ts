import { scheduleDeadline } from "@tome/spine/platform";
export { snapshotScheduleOptions } from "./schedule-snapshot.ts";

/** Track one activity attempt. A deadline stops both the activity and an optional
 * wait for its result. Ordinary cancellation still allows the activity to unwind. */
export function watchActivityDeadlines(
	controller: AbortController,
	stepKey: string,
	timeoutMs: number,
	heartbeatMs = 0,
	waiter?: AbortController,
) {
	function expire(reason: Error) {
		controller.abort(reason);
		waiter?.abort(reason);
	}
	let closed = false;
	let cancelHeartbeat: (() => void) | undefined;
	const cancelTimeout =
		timeoutMs > 0
			? scheduleDeadline(Date.now() + timeoutMs, () => {
					expire(new Error(`Step ${stepKey} timed out after ${timeoutMs}ms`));
				})
			: undefined;
	function heartbeat(): void {
		if (closed || controller.signal.aborted || !heartbeatMs) return;
		cancelHeartbeat?.();
		cancelHeartbeat = scheduleDeadline(Date.now() + heartbeatMs, () => {
			expire(new Error(`Step ${stepKey} missed its heartbeat for ${heartbeatMs}ms`));
		});
	}
	heartbeat();
	return {
		heartbeat,
		close() {
			closed = true;
			cancelTimeout?.();
			cancelHeartbeat?.();
		},
	};
}
