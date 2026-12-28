/** Run at most one refresh at a time. Concurrent requests share one follow-up, including after a failure. */
export function coalesceReload<T>(runOnce: () => Promise<T>): () => Promise<T> {
	let activeRun: Promise<T> | null = null;
	let queuedRun: Promise<T> | null = null;
	const startRun = (): Promise<T> => {
		// Publish the running promise before user code can request another refresh.
		const current = Promise.resolve()
			.then(runOnce)
			.finally(() => {
				if (!queuedRun) activeRun = null;
			});
		activeRun = current;
		return current;
	};

	const reload = (): Promise<T> => {
		if (!activeRun) {
			return startRun();
		}
		if (!queuedRun) {
			const next = () => {
				queuedRun = null;
				return startRun();
			};
			queuedRun = activeRun.then(next, next);
		}
		return queuedRun;
	};

	return reload;
}
