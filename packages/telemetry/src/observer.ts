/** Call a non-blocking observer immediately. An observer or its reporter cannot undo completed work. */
export function notifyObserver(callback: () => unknown, onError?: (error: unknown) => void): void {
	function failed(error: unknown) {
		if (onError) notifyObserver(() => onError(error));
	}
	try {
		const result = callback();
		if (result !== undefined) void Promise.resolve(result).catch(failed);
	} catch (error) {
		failed(error);
	}
}
