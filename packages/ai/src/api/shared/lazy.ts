import { notifyObserver } from "@tome/telemetry/observer";
import type { Api, AssistantMessage, AssistantMessageEvent, Model, ProviderStreams } from "../../types.ts";
import { pendingAssistantMessage } from "../../internal/assistant-message.ts";
import { raceWithAbortSignal } from "../../utils/abort.ts";
import { formatThrownValue } from "../../utils/diagnostics.ts";
import { AssistantMessageEventStream } from "../../utils/event-stream.ts";
export interface LazyStreamObserver {
	onEvent?(event: AssistantMessageEvent): void;
	onResult?(result: AssistantMessage | undefined): void;
}
export function lazyStream(
	model: Model<Api>,
	setup: () => Promise<AsyncIterable<AssistantMessageEvent>>,
	observer?: LazyStreamObserver,
	signal?: AbortSignal,
): AssistantMessageEventStream {
	const output = new AssistantMessageEventStream();
	let partial = pendingAssistantMessage(model);
	let finished = false;
	let iterator: AsyncIterator<AssistantMessageEvent> | undefined;
	const publish = (event: AssistantMessageEvent) => {
		output.push(event);
		if (observer?.onEvent) notifyObserver(() => observer.onEvent?.(event));
	};
	function closeSource() {
		const source = iterator;
		iterator = undefined;
		if (source) notifyObserver(() => source.return?.());
	}
	function finish(result: AssistantMessage | undefined, event?: AssistantMessageEvent) {
		finished = true;
		signal?.removeEventListener("abort", abort);
		if (event) publish(event);
		else output.end(result);
		if (observer?.onResult) notifyObserver(() => observer.onResult?.(result));
		closeSource();
	}
	function failed(error: unknown) {
		if (finished) return;
		const reason = signal?.aborted ? "aborted" : "error";
		let snapshot: AssistantMessage;
		try {
			snapshot = structuredClone(partial);
		} catch {
			// A custom provider can attach non-cloneable data to a partial message.
			snapshot = pendingAssistantMessage(model);
		}
		const message: AssistantMessage = { ...snapshot, stopReason: reason, errorMessage: formatThrownValue(error) };
		finish(message, { type: "error", reason, error: message });
	}
	function abort() {
		failed(signal?.reason);
	}
	async function forward() {
		signal?.throwIfAborted();
		const source = await setup();
		const cursor = source[Symbol.asyncIterator]();
		iterator = cursor;
		if (finished) return closeSource();
		while (!finished) {
			const next = await cursor.next();
			if (finished) return;
			if (next.done) {
				iterator = undefined;
				const hasResult = (
					value: AsyncIterable<AssistantMessageEvent>,
				): value is AsyncIterable<AssistantMessageEvent> & { result(): Promise<AssistantMessage> } =>
					typeof Reflect.get(value, "result") === "function";
				const result = hasResult(source) ? await source.result() : undefined;
				if (!finished) finish(result);
				return;
			}
			const event = next.value;
			if (event.type === "done") return finish(event.message, event);
			if (event.type === "error") return finish(event.error, event);
			partial = event.partial;
			publish(event);
		}
	}
	signal?.addEventListener("abort", abort, { once: true });
	void Promise.resolve().then(forward).catch(failed);
	return output;
}
export interface LazyApiCapabilities {
	fetchDeferred?: boolean;
	cancelDeferred?: boolean;
}
export function lazyApi(load: () => Promise<ProviderStreams>, capabilities?: LazyApiCapabilities): ProviderStreams {
	const open = (signal?: AbortSignal) => {
		signal?.throwIfAborted();
		return signal ? raceWithAbortSignal(load(), signal) : load();
	};
	const result: ProviderStreams = {
		stream: (model, context, options) =>
			lazyStream(
				model,
				async () => (await open(options?.signal)).stream(model, context, options),
				undefined,
				options?.signal,
			),
		streamSimple: (model, context, options) =>
			lazyStream(
				model,
				async () => (await open(options?.signal)).streamSimple(model, context, options),
				undefined,
				options?.signal,
			),
	};
	if (capabilities?.fetchDeferred)
		result.fetchDeferred = (model, handle, options) =>
			lazyStream(
				model,
				async () => {
					const api = await open(options?.signal);
					if (!api.fetchDeferred) throw new Error("API does not support deferred responses");
					return api.fetchDeferred(model, handle, options);
				},
				undefined,
				options?.signal,
			);
	if (capabilities?.cancelDeferred)
		result.cancelDeferred = async (model, handle, options) => {
			const api = await open(options?.signal);
			if (!api.cancelDeferred) throw new Error("API cannot cancel deferred responses");
			await api.cancelDeferred(model, handle, options);
		};
	return result;
}
