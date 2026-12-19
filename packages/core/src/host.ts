export interface AsyncScope<T> {
	getStore(): T | undefined;
	run<R>(value: T, callback: () => R): R;
	exit<R>(callback: () => R): R;
}

const hooks = globalThis.process?.getBuiltinModule?.("node:async_hooks");

/** Native Node callback capture is deliberately unavailable on hosts without async context. */
export function createAsyncScope<T>(): AsyncScope<T> {
	if (hooks) return new hooks.AsyncLocalStorage<T>();
	return {
		getStore: () => undefined,
		run() {
			throw new Error(
				"Callback-only nonCancellable requires Node async context; use withCleanup(scope => ...) on this host",
			);
		},
		exit: (callback) => callback(),
	};
}

export const randomUUID = (): string => globalThis.crypto.randomUUID();

/** Arm a cancellable host timer for an absolute timestamp, including deadlines beyond one native timer's range. */
export function scheduleDeadline(
	at: number,
	callback: () => void,
	options: { readonly now?: () => number; readonly ref?: boolean } = {},
): () => void {
	if (Number.isNaN(at)) throw new RangeError("Deadline must not be NaN");
	const now = options.now ?? Date.now;
	let timer: ReturnType<typeof setTimeout>;
	function arm(remaining: number): void {
		timer = setTimeout(
			() => {
				const left = at - now();
				if (left > 0) arm(left);
				else callback();
			},
			Math.max(0, Math.min(Math.ceil(remaining), 2_147_483_647)),
		);
		if (options.ref === false && typeof timer === "object" && "unref" in timer) timer.unref();
	}
	arm(at - now());
	return () => clearTimeout(timer);
}

/** Track one activity attempt. Heartbeats renew the idle timer until the caller closes the attempt. */
export function watchActivityDeadlines(controller: AbortController, name: string, timeoutMs: number, heartbeatMs = 0) {
	let closed = false;
	let cancelHeartbeat: (() => void) | undefined;
	const cancelTimeout =
		timeoutMs > 0
			? scheduleDeadline(Date.now() + timeoutMs, () => {
					controller.abort(new Error(`Activity "${name}" timed out after ${timeoutMs}ms`));
				})
			: undefined;
	function heartbeat(): void {
		if (closed || controller.signal.aborted || !heartbeatMs) return;
		cancelHeartbeat?.();
		cancelHeartbeat = scheduleDeadline(Date.now() + heartbeatMs, () => {
			controller.abort(new Error(`Activity "${name}" missed heartbeat timeout (${heartbeatMs}ms)`));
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

export function delay(
	ms: number,
	_value?: undefined,
	options: { readonly signal?: AbortSignal; readonly ref?: boolean } = {},
): Promise<void> {
	const signal = options.signal;
	if (signal?.aborted) return Promise.reject(signal.reason);
	return new Promise((resolve, reject) => {
		const abort = () => {
			cancel();
			signal?.removeEventListener("abort", abort);
			reject(signal?.reason);
		};
		const cancel = scheduleDeadline(
			Date.now() + ms,
			() => {
				signal?.removeEventListener("abort", abort);
				resolve();
			},
			options,
		);
		signal?.addEventListener("abort", abort, { once: true });
	});
}

/** Cleanup ignores user cancellation, but cannot outlive infrastructure shutdown. */
export async function runCleanup<C, T>(
	infrastructure: AbortSignal,
	context: (signal: AbortSignal) => C,
	body: (scope: C) => Promise<T>,
): Promise<T> {
	const fresh = new AbortController();
	const abort = () => fresh.abort(infrastructure.reason);
	if (infrastructure.aborted) abort();
	else infrastructure.addEventListener("abort", abort, { once: true });
	try {
		return await body(context(fresh.signal));
	} finally {
		infrastructure.removeEventListener("abort", abort);
	}
}

/** Stop waiting on abort while continuing to observe the underlying promise. */
export function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
	if (!signal) return promise;
	if (signal.aborted) {
		promise.catch(() => {});
		return Promise.reject(signal.reason ?? new Error("Aborted"));
	}
	return new Promise<T>((resolve, reject) => {
		const onAbort = () => {
			reject(signal.reason ?? new Error("Aborted"));
		};
		signal.addEventListener("abort", onAbort, { once: true });
		promise.then(
			(value) => {
				signal.removeEventListener("abort", onAbort);
				resolve(value);
			},
			(error) => {
				signal.removeEventListener("abort", onAbort);
				reject(error);
			},
		);
	});
}
