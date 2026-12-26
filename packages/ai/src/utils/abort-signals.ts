export interface CombinedAbortSignal {
	signal?: AbortSignal;
	cleanup: () => void;
}
export function combineAbortSignals(signals: readonly (AbortSignal | undefined)[]): CombinedAbortSignal {
	const active = signals.filter((signal): signal is AbortSignal => signal !== undefined);
	if (active.length === 0) return { cleanup() {} };
	const alreadyAborted = active.find((signal) => signal.aborted);
	if (alreadyAborted) return { signal: alreadyAborted, cleanup() {} };
	const controller = new AbortController();
	const cleanups: (() => void)[] = [];
	const dispose = () => {
		while (cleanups.length > 0) cleanups.pop()?.();
	};
	for (const signal of active) {
		const abort = () => {
			dispose();
			if (!controller.signal.aborted) controller.abort(signal.reason);
		};
		signal.addEventListener("abort", abort, { once: true });
		cleanups.push(() => signal.removeEventListener("abort", abort));
	}
	return {
		signal: controller.signal,
		cleanup: dispose,
	};
}
