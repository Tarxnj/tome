export function sleep(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		signal.throwIfAborted();
		const abort = () => {
			clearTimeout(timer);
			reject(signal.reason);
		};
		const timer = setTimeout(() => {
			signal.removeEventListener("abort", abort);
			resolve();
		}, ms);
		try {
			signal.addEventListener("abort", abort, { once: true });
		} catch (error) {
			clearTimeout(timer);
			signal.removeEventListener("abort", abort);
			reject(error);
		}
	});
}
