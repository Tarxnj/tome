import { notifyObserver } from "@tome/telemetry/observer";
import type { Api, AssistantMessage, AssistantMessageEvent, Model, ProviderStreams } from "../../types.ts";
import { emptyUsage } from "../../internal/assistant-message.ts";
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
	const timestamp = Date.now(),
		output = new AssistantMessageEventStream();
	let observed = false;
	const notifyEvent = (event: AssistantMessageEvent) => {
		if (observer?.onEvent) notifyObserver(() => observer.onEvent?.(event));
	};
	const complete = (result: AssistantMessage | undefined) => {
		observed = true;
		if (observer?.onResult) notifyObserver(() => observer.onResult?.(result));
	};
	void Promise.resolve()
		.then(setup)
		.then(async (source) => {
			for await (const event of source) {
				output.push(event);
				notifyEvent(event);
				if (event.type === "done" || event.type === "error") {
					complete(event.type === "done" ? event.message : event.error);
					return;
				}
			}
			const hasResult = (
				value: AsyncIterable<AssistantMessageEvent>,
			): value is AsyncIterable<AssistantMessageEvent> & { result(): Promise<AssistantMessage> } =>
				typeof Reflect.get(value, "result") === "function";
			const result = hasResult(source) ? await source.result() : undefined;
			output.end(result);
			complete(result);
		})
		.catch((error) => {
			if (observed) return;
			const reason = signal?.aborted ? "aborted" : "error";
			const message: AssistantMessage = {
				role: "assistant",
				content: [],
				api: model.api,
				provider: model.provider,
				model: model.id,
				usage: emptyUsage(),
				stopReason: reason,
				errorMessage: formatThrownValue(error),
				timestamp,
			};
			const event: AssistantMessageEvent = { type: "error", reason, error: message };
			output.push(event);
			notifyEvent(event);
			complete(message);
		});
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
