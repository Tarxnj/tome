export function sleep(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		signal.throwIfAborted();
		if (!Number.isFinite(ms)) throw new Error("Delay must be finite");
		let remaining = ms;
		const abort = () => {
			clearTimeout(timer);
			reject(signal.reason);
		};
		const schedule = (): ReturnType<typeof setTimeout> => {
			const duration = Math.min(remaining, 2_147_483_647);
			return setTimeout(() => {
				remaining -= duration;
				if (remaining > 0) timer = schedule();
				else {
					signal.removeEventListener("abort", abort);
					resolve();
				}
			}, duration);
		};
		let timer = schedule();
		try {
			signal.addEventListener("abort", abort, { once: true });
		} catch (error) {
			clearTimeout(timer);
			signal.removeEventListener("abort", abort);
			reject(error);
		}
	});
}
