const cancelledBy = new WeakMap<AbortSignal, AbortSignal>();

export function forwardAbort(target: AbortController, source: AbortSignal): void {
	if (!target.signal.aborted && target.signal !== source && !cancelledBy.has(target.signal)) {
		cancelledBy.set(target.signal, source);
	}
	target.abort(source.reason);
}

export function cancellationSource(signal: AbortSignal): AbortSignal {
	const seen = new Set<AbortSignal>();
	let current = signal;
	let source = cancelledBy.get(current);
	while (source && !seen.has(source)) {
		seen.add(current);
		current = source;
		source = cancelledBy.get(current);
	}
	return current;
}
