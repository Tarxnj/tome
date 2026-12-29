import { errorMessage } from "../error-message.ts";
import { notifyObserver } from "../state/observer.ts";

const defaultWindow = 64;

function checkLimit(limit: number, minimum: number) {
	if (!Number.isSafeInteger(limit) || limit < minimum) throw new RangeError("Invalid call limit.");
}

export type CallRequest<Request> = { kind: "call"; seq: number; request: Request } | { kind: "abort"; seq: number };

type CallResult =
	{ kind: "result"; seq: number; result: unknown; error?: never } | { kind: "result"; seq: number; error: string };

type ProgressReport<Progress> = { kind: "progress"; seq: number; progress: Progress };

export type CallReply<Progress = never> = CallResult | ([Progress] extends [never] ? never : ProgressReport<Progress>);

export interface CallClient<Request, Progress = never> {
	call(request: Request, signal?: AbortSignal, onProgress?: (value: Progress) => void): Promise<unknown>;
	receive(reply: CallReply<Progress>): void;
	close(): void;
}

/** Use one client per ordered channel. Attach receive to replies and close on disconnect. */
export function createCallClient<Request, Progress = never>(
	send: (message: CallRequest<Request>) => unknown,
	{ maxInFlight = defaultWindow, maxQueued = 256 } = {},
): CallClient<Request, Progress> {
	checkLimit(maxInFlight, 1);
	checkLimit(maxQueued, 0);
	type Answer = PromiseWithResolvers<unknown> & { onProgress?: (value: Progress) => void };
	const pending = new Map<number, Answer>();
	const queue = new Map<number, { request: Request; answer: Answer }>();
	let sequence = 0;
	let closed = false;
	let dispatching = false;

	function dispatch() {
		if (dispatching) return;
		dispatching = true;
		try {
			for (const [seq, { request, answer }] of queue) {
				if (pending.size >= maxInFlight) break;
				queue.delete(seq);
				pending.set(seq, answer);
				notifyObserver(
					() => send({ kind: "call", seq, request }),
					(error) => {
						if (!pending.delete(seq)) return;
						answer.reject(error);
						dispatch();
					},
				);
			}
		} finally {
			dispatching = false;
		}
	}
	function close() {
		closed = true;
		const error = new Error("Call channel closed.");
		for (const answer of pending.values()) answer.reject(error);
		for (const { answer } of queue.values()) answer.reject(error);
		pending.clear();
		queue.clear();
	}
	return {
		async call(request, signal, onProgress) {
			if (closed) throw new Error("Call channel closed.");
			signal?.throwIfAborted();
			if (pending.size >= maxInFlight && queue.size >= maxQueued) throw new Error("Call queue full.");
			const seq = ++sequence;
			const answer: Answer = Promise.withResolvers<unknown>();
			if (onProgress) answer.onProgress = onProgress;
			function abort() {
				const queued = queue.delete(seq);
				if (!queued && !pending.delete(seq)) return;
				answer.reject(signal?.reason);
				if (!queued) notifyObserver(() => send({ kind: "abort", seq }), close);
				dispatch();
			}
			signal?.addEventListener("abort", abort, { once: true });
			try {
				queue.set(seq, { request, answer });
				dispatch();
				return await answer.promise;
			} finally {
				signal?.removeEventListener("abort", abort);
			}
		},
		receive(reply) {
			const response = pending.get(reply.seq);
			if (!response) return;
			if (reply.kind === "progress") {
				notifyObserver(() => response.onProgress?.(reply.progress));
				return;
			}
			pending.delete(reply.seq);
			if (reply.error !== undefined) response.reject(new Error(reply.error));
			else response.resolve(reply.result);
			dispatch();
		},
		close,
	};
}

export interface CallHandler<Request> {
	receive(message: CallRequest<Request>): Promise<void>;
	close(): void;
}

type RunCall<Request, Progress> = (
	request: Request,
	signal: AbortSignal,
	report: (value: Progress) => void,
) => Promise<unknown>;

/** Serve an ordered, authenticated channel. The application checks operation permissions inside run. */
export function createCallHandler<Request, Progress = never>(
	run: RunCall<Request, Progress>,
	send: (reply: CallReply<Progress>) => unknown,
	options?: { maxInFlight?: number | undefined },
): CallHandler<Request>;
export function createCallHandler<Request, Progress>(
	run: RunCall<Request, Progress>,
	send: (reply: CallResult | ProgressReport<Progress>) => unknown,
	{ maxInFlight = defaultWindow } = {},
): CallHandler<Request> {
	checkLimit(maxInFlight, 1);
	const pending = new Map<number, AbortController>();
	let last = 0;
	let closed = false;
	return {
		async receive(message) {
			const { seq } = message;
			if (closed || !Number.isSafeInteger(seq)) return;
			if (message.kind === "abort") {
				// An operation may keep running after receiving an abort signal.
				pending.get(seq)?.abort();
				return;
			}
			if (message.kind !== "call" || seq <= last) return;
			last = seq;
			if (pending.size >= maxInFlight) {
				await send({ kind: "result", seq, error: "Call channel busy." });
				return;
			}
			const controller = new AbortController();
			pending.set(seq, controller);
			let reply: CallResult;
			try {
				const result = await run(message.request, controller.signal, (progress) => {
					if (!controller.signal.aborted && pending.has(seq))
						notifyObserver(() => send({ kind: "progress", seq, progress }));
				});
				reply = { kind: "result", seq, result };
			} catch (error) {
				reply = { kind: "result", seq, error: errorMessage(error) };
			} finally {
				pending.delete(seq);
			}
			if (!controller.signal.aborted) await send(reply);
		},
		close() {
			closed = true;
			for (const controller of pending.values()) controller.abort();
			pending.clear();
		},
	};
}
