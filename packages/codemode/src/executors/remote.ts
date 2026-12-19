import type { CodemodeError, CodemodeSandboxBaseOptions } from "../sandbox/sandbox-types.ts";
import type { CodemodeWasmModule } from "../sandbox/load-wasm.ts";
import { CodemodeSandboxBase, ignoreShutdownError, type VmChannel, type VmLauncher } from "../vm-execution.ts";
import { errorMessage } from "../errors.ts";
import { DEFAULT_INTERRUPT_BUDGET, inlineLauncher } from "./inline.ts";
import {
	isWorkerToHostMessage,
	type HostToWorkerMessage,
	type VmStartData,
	type WorkerToHostMessage,
} from "../worker-messages.ts";
export interface CodemodeRemoteRequest {
	data: VmStartData;
	interruptBudget?: number;
}
export type CodemodeRemoteMessage = WorkerToHostMessage | { type: "failure"; error: CodemodeError };
export type CodemodeRemoteReply = HostToWorkerMessage | { type: "stop" } | null;
export type CodemodeRemoteExchange = (messages: CodemodeRemoteMessage[]) => Promise<CodemodeRemoteReply>;
export interface CodemodeRemote {
	execute(request: CodemodeRemoteRequest, exchange: CodemodeRemoteExchange): Promise<void>;
}
export interface RemoteCodemodeSandboxOptions extends CodemodeSandboxBaseOptions {
	remote: () => CodemodeRemote;
	interruptBudget?: number;
}
export interface CodemodeServeOptions {
	wasm: CodemodeWasmModule | Promise<CodemodeWasmModule>;
	maxInterruptBudget?: number;
	maxMemoryLimitBytes?: number;
}
export function serveCodemodeRemote(
	request: CodemodeRemoteRequest,
	exchange: CodemodeRemoteExchange,
	options: CodemodeServeOptions,
): Promise<void> {
	const limit =
		options.maxInterruptBudget !== undefined &&
		Number.isFinite(options.maxInterruptBudget) &&
		options.maxInterruptBudget > 0
			? options.maxInterruptBudget
			: DEFAULT_INTERRUPT_BUDGET;
	const requestedBudget = request.interruptBudget;
	const budget =
		typeof requestedBudget === "number" && Number.isFinite(requestedBudget) && requestedBudget > 0
			? Math.min(limit, requestedBudget)
			: limit;
	const requested = request.data.memoryLimitBytes,
		cap = options.maxMemoryLimitBytes;
	const validRequested =
		typeof requested === "number" && Number.isFinite(requested) && requested > 0 ? requested : undefined;
	const data = {
		...request.data,
		memoryLimitBytes:
			validRequested === undefined ? cap : cap === undefined ? validRequested : Math.min(cap, validRequested),
	};
	return new Promise((resolve) => {
		let channel: VmChannel | undefined,
			ended = false,
			stopped = false,
			buffer: CodemodeRemoteMessage[] = [],
			size = 0,
			nonCallChain: Promise<void> = Promise.resolve();
		const replies: HostToWorkerMessage[] = [];
		const take = (): CodemodeRemoteMessage[] => {
			const batch = buffer;
			buffer = [];
			size = 0;
			return batch;
		};
		const finish = (message?: CodemodeRemoteMessage): void => {
			if (ended) return;
			ended = true;
			const batch = take();
			void nonCallChain
				.then(() => (message && !stopped ? exchange([...batch, message]).catch(() => null) : null))
				.then(() => channel?.stop())
				.catch(ignoreShutdownError)
				.then(() => resolve());
		};
		const accept = (reply: CodemodeRemoteReply): void => {
			if (reply !== null && reply.type === "stop") {
				stopped = true;
				finish();
				return;
			}
			if (ended || reply === null) return;
			if (channel) channel.post(reply);
			else replies.push(reply);
		};
		const sendNonCall = (batch: CodemodeRemoteMessage[]): void => {
			nonCallChain = nonCallChain.then(() =>
				stopped
					? undefined
					: Promise.resolve()
							.then(() => exchange(batch))
							.then(accept, () => finish()),
			);
		};
		const sendCall = (batch: CodemodeRemoteMessage[]): void => {
			const preceding = nonCallChain;
			void preceding.then(() => (ended || stopped ? null : exchange(batch))).then(accept, () => finish());
		};
		const message = (value: unknown): void => {
			if (ended) return;
			if (!isWorkerToHostMessage(value)) {
				finish({ type: "failure", error: { kind: "sandbox", message: "Invalid message from the worker" } });
				return;
			}
			switch (value.type) {
				case "output":
					buffer.push(value);
					size += value.item.type === "text" ? value.item.text.length : value.item.data.length;
					if (buffer.length >= 1000 || size >= 1048576) sendNonCall(take());
					break;
				case "started":
					buffer.push(value);
					break;
				case "idle":
					sendNonCall([...take(), value]);
					break;
				case "call": {
					const prefix = take();
					if (prefix.length > 0) sendNonCall(prefix);
					sendCall([value]);
					break;
				}
				default:
					finish(value);
					break;
			}
		};
		Promise.resolve(
			inlineLauncher(options.wasm, budget)(data, {
				message,
				failure: (error) => finish({ type: "failure", error }),
			}),
		).then(
			(started) => {
				channel = started;
				if (ended) {
					void started.stop().catch(ignoreShutdownError);
					return;
				}
				for (const reply of replies.splice(0)) started.post(reply);
			},
			(error) => finish({ type: "failure", error: { kind: "sandbox", message: errorMessage(error) } }),
		);
	});
}
function validRemoteFailure(error: unknown): CodemodeError {
	if (
		typeof error === "object" &&
		error !== null &&
		"kind" in error &&
		"message" in error &&
		typeof error.message === "string"
	) {
		if (error.kind === "timeout" || error.kind === "aborted" || error.kind === "sandbox") {
			return { kind: error.kind, message: error.message };
		}
		if (error.kind === "script") {
			const record = error as { name?: unknown; stack?: unknown };
			if (
				(record.name === undefined || typeof record.name === "string") &&
				(record.stack === undefined || typeof record.stack === "string")
			) {
				return {
					kind: "script",
					message: error.message,
					...(record.name === undefined ? {} : { name: record.name }),
					...(record.stack === undefined ? {} : { stack: record.stack }),
				};
			}
		}
	}
	return { kind: "sandbox", message: "Remote sandbox reported an invalid failure" };
}
function inspectBatch(messages: CodemodeRemoteMessage[]): number | string | undefined {
	let call: number | undefined;
	let final = false;
	for (const message of messages) {
		if (final) return "message after a terminal result";
		if (message?.type !== "failure" && !isWorkerToHostMessage(message)) return "an unknown message";
		if (message.type === "call") {
			if (call === message.id) return "a duplicate call";
			if (call !== undefined) return "multiple calls in one batch";
			call = message.id;
		}
		final = message.type === "failure" || message.type === "done" || message.type === "crash";
	}
	return final && call !== undefined ? "a call and a terminal result in one batch" : call;
}
function remoteLauncher(options: Pick<RemoteCodemodeSandboxOptions, "remote" | "interruptBudget">): VmLauncher {
	const { remote, interruptBudget } = options;
	return (data, events) => {
		let stopped = false,
			terminal = false;
		const answers = new Map<number, (reply: CodemodeRemoteReply) => void>();
		const exchange: CodemodeRemoteExchange = (messages) =>
			new Promise((resolve) => {
				if (stopped || terminal) {
					resolve({ type: "stop" });
					return;
				}
				const call = Array.isArray(messages) ? inspectBatch(messages) : "an invalid batch";
				if (typeof call === "string") {
					terminal = true;
					resolve({ type: "stop" });
					events.failure({ kind: "sandbox", message: `Remote sandbox sent ${call}` });
					return;
				}
				if (call === undefined) resolve(null);
				else if (answers.has(call)) resolve({ type: "stop" });
				else answers.set(call, resolve);
				for (const value of messages) {
					if (value.type === "failure") {
						terminal = true;
						events.failure(validRemoteFailure(value.error));
					} else {
						if (value.type === "done" || value.type === "crash") terminal = true;
						events.message(value);
					}
				}
			});
		let target: CodemodeRemote;
		try {
			target = remote();
		} catch (error) {
			throw new Error(`Failed to reach the remote sandbox: ${errorMessage(error)}`);
		}
		const request: CodemodeRemoteRequest = {
			data,
			...(interruptBudget === undefined ? {} : { interruptBudget }),
		};
		void Promise.resolve()
			.then(() => {
				if (stopped) return;
				return target.execute(request, exchange);
			})
			.then(
				() => {
					if (!stopped && !terminal)
						events.failure({ kind: "sandbox", message: "Remote sandbox returned before the script settled" });
				},
				(error) => {
					if (!stopped)
						events.failure({ kind: "sandbox", message: `Remote sandbox failed: ${errorMessage(error)}` });
				},
			);
		return {
			post(message) {
				const answer = answers.get(message.id);
				answers.delete(message.id);
				answer?.(message);
			},
			async stop() {
				stopped = true;
				for (const answer of answers.values()) answer({ type: "stop" });
				answers.clear();
			},
		};
	};
}
export class RemoteCodemodeSandbox extends CodemodeSandboxBase {
	constructor(options: RemoteCodemodeSandboxOptions) {
		super(options, remoteLauncher(options));
	}
}
