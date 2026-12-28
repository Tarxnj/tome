import { getEventListeners } from "node:events";
import { clearTimeout, setTimeout } from "node:timers";
import { expect, test } from "vitest";
import { stream as anthropic } from "../src/api/anthropic/messages.ts";
import { stream as tome } from "../src/api/tome/messages.ts";
import { stream as subscription } from "../src/api/openai/codex-responses.ts";
import { stream as gemini } from "../src/api/google/generative-ai.ts";
import { stream as vertex } from "../src/api/google/vertex.ts";
import { stream as azure } from "../src/api/azure/responses.ts";
import { googleInteractionsApi } from "../src/api/google/interactions.lazy.ts";
import { stream as mistral } from "../src/api/mistral/chat-completions.ts";
import { stream as completions } from "../src/api/openai/chat-completions.ts";
import { stream as responses } from "../src/api/openai/responses.ts";
import { classify } from "../src/api/openai/decisions.ts";
import { postClassifierRequest } from "../src/api/shared/classifier-http.ts";
import { generateImages } from "../src/api/openrouter/chat-images.ts";
import { fauxAssistantMessage } from "../src/providers/faux.ts";
import type { Model, StreamOptions } from "../src/types.ts";
import { isRetryableAssistantError, retryAssistantCall } from "../src/utils/retry.ts";
import { normalizeContext } from "../src/utils/transcript.ts";

const base = {
	id: "body-cleanup",
	name: "Body cleanup",
	provider: "offline",
	baseUrl: "https://provider.invalid/v1",
	reasoning: false,
	input: ["text"],
	contextWindow: 1000,
	maxTokens: 100,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
} satisfies Omit<Model<"tome-messages">, "api">;
const context = normalizeContext({ messages: [{ role: "user", content: "Hello", timestamp: 0 }] });
const providers = [
	{
		name: "Google",
		frame: 'data: {"candidates":[{"content":{"parts":[{"text":"hello"}]}}]}\n\n',
		run: (options: StreamOptions) => gemini({ ...base, api: "google-generative-ai" }, context, options),
	},
	{
		name: "Vertex",
		frame: 'data: {"candidates":[{"content":{"parts":[{"text":"hello"}]}}]}\n\n',
		run: (options: StreamOptions) => vertex({ ...base, api: "google-vertex" }, context, options),
	},
	{
		name: "Anthropic",
		frame: 'event: message_stop\ndata: {"type":"message_stop"}\n\n',
		run: (options: StreamOptions) => anthropic({ ...base, api: "anthropic-messages" }, context, options),
	},
	{
		name: "tome messages",
		frame: 'data: {"type":"start"}\n\n',
		run: (options: StreamOptions) => tome({ ...base, api: "tome-messages" }, context, options),
	},
];

const subscriptionStream = (options: StreamOptions) =>
	subscription({ ...base, api: "openai-codex-responses" }, context, {
		...options,
		transport: "sse",
		apiKey: `a.${btoa(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "cleanup" } }))}.b`,
	});
const googleStream = (options: StreamOptions) =>
	googleInteractionsApi().stream({ ...base, api: "google-interactions" }, context, {
		...options,
		headers: { authorization: "Bearer local-test" },
	});

test.each([
	[
		"tome messages",
		(options: StreamOptions) => tome({ ...base, api: "tome-messages" }, context, options),
		{ type: "done", reason: "stop", usage: fauxAssistantMessage([]).usage },
	],
	["Google interactions", googleStream, { event_type: "interaction.completed", interaction: { status: "completed" } }],
] as const)("%s respects cancellation in the terminal event callback", async (_label, run, frame) => {
	const controller = new AbortController();
	const result = await run({
		apiKey: "offline",
		signal: controller.signal,
		fetch: async () => new Response(`data: ${JSON.stringify(frame)}\n\n`),
		onProviderStreamEvent: () => controller.abort(),
	}).result();
	expect(result.stopReason).toBe("aborted");
});

test("a stuck cleanup cannot hold a cancelled SSE read or retain its body lock", async () => {
	const cancellation = new AbortController();
	const ready = Promise.withResolvers<void>(),
		release = Promise.withResolvers<void>();
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(new TextEncoder().encode('data: {"type":"start"}\n\n'));
		},
		cancel() {
			return release.promise;
		},
	});
	const request = tome({ ...base, api: "tome-messages" }, context, {
		apiKey: "offline",
		signal: cancellation.signal,
		fetch: async () => new Response(body),
		onProviderStreamEvent: () => ready.resolve(),
	}).result();
	await ready.promise;
	cancellation.abort();
	try {
		const result = await Promise.race([request, new Promise<void>((resolve) => setImmediate(resolve))]);
		expect(result).toMatchObject({ stopReason: "aborted" });
		expect(body.locked).toBe(false);
	} finally {
		release.resolve();
		await request;
	}
});

test("a cancelled Mistral request does not start a custom fetch", async () => {
	let sent = false;
	const result = await mistral({ ...base, api: "mistral-conversations" }, context, {
		apiKey: "offline",
		signal: AbortSignal.abort(),
		fetch: async () => {
			sent = true;
			return new Response();
		},
	}).result();
	expect(result.stopReason).toBe("aborted");
	expect(sent).toBe(false);
});

test.each([
	["tome messages", (options: StreamOptions) => tome({ ...base, api: "tome-messages" }, context, options)],
	["Google interactions", googleStream],
	["Mistral", (options: StreamOptions) => mistral({ ...base, api: "mistral-conversations" }, context, options)],
	["OpenAI", (options: StreamOptions) => completions({ ...base, api: "openai-completions" }, context, options)],
	["Anthropic", (options: StreamOptions) => anthropic({ ...base, api: "anthropic-messages" }, context, options)],
] as const)("%s returns a terminal error even if a callback throws an unreadable error", async (_label, run) => {
	const failure = Object.defineProperty(new Error(), "message", {
		get() {
			throw new Error("closed");
		},
	});
	const result = run({
		apiKey: "offline",
		onPayload() {
			throw failure;
		},
		fetch: async () => {
			throw new Error("unexpected request");
		},
	}).result();
	expect(await Promise.race([result, new Promise<void>((resolve) => setImmediate(resolve))])).toMatchObject({
		stopReason: "error",
		errorMessage: "Error",
	});
});

test.each([
	["Subscription SSE", subscriptionStream],
	["tome messages", (options: StreamOptions) => tome({ ...base, api: "tome-messages" }, context, options)],
	["Google interactions", googleStream],
	["Mistral", (options: StreamOptions) => mistral({ ...base, api: "mistral-conversations" }, context, options)],
	[
		"OpenAI completions",
		(options: StreamOptions) => completions({ ...base, api: "openai-completions" }, context, options),
	],
	["OpenAI responses", (options: StreamOptions) => responses({ ...base, api: "openai-responses" }, context, options)],
] as const)("%s cancels its unfinished body when onResponse throws", async (_name, run) => {
	let cancelled = 0;
	const release = Promise.withResolvers<void>();
	const body = new ReadableStream<Uint8Array>({
		cancel() {
			cancelled++;
			return release.promise;
		},
	});
	const request = run({
		apiKey: "offline",
		maxRetries: 0,
		fetch: async () => new Response(body),
		onResponse() {
			throw new Error("Local observer failed");
		},
	}).result();
	try {
		const result = await Promise.race([request, new Promise<void>((resolve) => setImmediate(resolve))]);
		expect(result).toMatchObject({ stopReason: "error", errorMessage: "Local observer failed" });
		expect({ cancelled, locked: body.locked }).toEqual({ cancelled: 1, locked: false });
	} finally {
		release.resolve();
		await request;
	}
});

test.each(["images", "classifier"] as const)(
	"%s cancels its unfinished JSON body when onResponse throws",
	async (kind) => {
		let cancelled = 0;
		const release = Promise.withResolvers<void>();
		const body = new ReadableStream<Uint8Array>({
			cancel() {
				cancelled++;
				return release.promise;
			},
		});
		const options = {
			apiKey: "offline",
			maxRetries: 0,
			fetch: async () => new Response(body),
			onResponse() {
				throw new Error("Local observer failed");
			},
		};
		const request =
			kind === "images"
				? generateImages(
						{ ...base, type: "image", api: "openrouter-chat-images", output: ["image"] },
						{ input: [{ type: "text", text: "Draw" }] },
						options,
					)
				: classify({ ...base, type: "classifier", api: "openai-decisions" }, { state: {}, questions: {} }, options);
		try {
			const result = await Promise.race([request, new Promise<void>((resolve) => setImmediate(resolve))]);
			expect(result).toMatchObject({ stopReason: "error", errorMessage: "Local observer failed" });
			expect({ cancelled, locked: body.locked }).toEqual({ cancelled: 1, locked: false });
		} finally {
			release.resolve();
			await request;
		}
	},
);

for (const provider of providers) {
	test.each(["onResponse", "onProviderStreamEvent"] as const)(
		`${provider.name} cancels its unfinished body when %s throws`,
		async (observer) => {
			let cancelled = 0;
			const body = new ReadableStream<Uint8Array>({
				start(controller) {
					controller.enqueue(new TextEncoder().encode(provider.frame));
				},
				cancel() {
					cancelled++;
				},
			});
			const result = await provider
				.run({
					apiKey: "offline",
					fetch: async () => new Response(body),
					[observer]() {
						throw new Error("Local observer failed");
					},
				})
				.result();
			await new Promise<void>((resolve) => setImmediate(resolve));
			expect(result).toMatchObject({ stopReason: "error", errorMessage: "Local observer failed" });
			expect({ cancelled, locked: body.locked }).toEqual({ cancelled: 1, locked: false });
		},
	);

	test(`${provider.name} cancels a pending body read and releases its abort listener`, async () => {
		const controller = new AbortController();
		let cancelled = 0;
		const body = new ReadableStream<Uint8Array>({
			cancel() {
				cancelled++;
			},
		});
		const result = provider
			.run({
				apiKey: "offline",
				signal: controller.signal,
				fetch: async () => new Response(body),
			})
			.result();
		await new Promise<void>((resolve) => setImmediate(resolve));
		controller.abort(new Error("Local cancellation"));
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			const outcome = await Promise.race([
				result,
				new Promise<undefined>((resolve) => {
					timer = setTimeout(() => resolve(undefined), 200);
				}),
			]);
			expect(outcome).toMatchObject({ stopReason: "aborted" });
			expect({
				cancelled,
				locked: body.locked,
				listeners: getEventListeners(controller.signal, "abort").length,
			}).toEqual({ cancelled: 1, locked: false, listeners: 0 });
		} finally {
			clearTimeout(timer);
		}
	});
}

test("tome messages cancels an unfinished body after its terminal event", async () => {
	let cancelled = 0;
	const terminal = { type: "done", reason: "stop", usage: fauxAssistantMessage([]).usage };
	const body = new ReadableStream<Uint8Array>({
		start(controller) {
			controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(terminal)}\n\n`));
		},
		cancel() {
			cancelled++;
		},
	});
	expect(
		await tome({ ...base, api: "tome-messages" }, context, {
			apiKey: "offline",
			fetch: async () => new Response(body),
		}).result(),
	).toMatchObject({ stopReason: "stop" });
	await new Promise<void>((resolve) => setImmediate(resolve));
	expect({ cancelled, locked: body.locked }).toEqual({ cancelled: 1, locked: false });
});

type RequestOptions = Pick<StreamOptions, "apiKey" | "maxRetries" | "signal" | "fetch">;
const sdkProviders = [
	["Google", (options: StreamOptions) => gemini({ ...base, api: "google-generative-ai" }, context, options)],
	["Vertex", (options: StreamOptions) => vertex({ ...base, api: "google-vertex" }, context, options)],
	[
		"OpenAI completions",
		(options: StreamOptions) => completions({ ...base, api: "openai-completions" }, context, options),
	],
	["OpenAI responses", (options: StreamOptions) => responses({ ...base, api: "openai-responses" }, context, options)],
	["Azure", (options: StreamOptions) => azure({ ...base, api: "azure-openai-responses" }, context, options)],
	["Anthropic", (options: StreamOptions) => anthropic({ ...base, api: "anthropic-messages" }, context, options)],
] as const;
const chatProviders = [
	...sdkProviders,
	["Mistral", (options: StreamOptions) => mistral({ ...base, api: "mistral-conversations" }, context, options)],
	["Google interactions", googleStream],
	["Subscription SSE", subscriptionStream],
	["tome messages", (options: StreamOptions) => tome({ ...base, api: "tome-messages" }, context, options)],
] as const;
const requests = [
	...chatProviders.map(([name, stream]) => [name, (options: RequestOptions) => stream(options).result()] as const),
	[
		"Classifier",
		(options: RequestOptions) =>
			classify({ ...base, type: "classifier", api: "openai-decisions" }, { state: {}, questions: {} }, options),
	],
] as const;

function observerFailure() {
	return Object.assign(new Error("Response observer failed with HTTP 503"), {
		status: 503,
		headers: new Headers({ "retry-after-ms": "0" }),
	});
}

for (const mode of ["an HTTP error", "a string"]) {
	test.each(chatProviders)(`%s does not retry when onResponse rejects with ${mode}`, async (_name, run) => {
		const observed: number[] = [];
		const failure = observerFailure();
		let attempts = 0;
		const result = await run({
			apiKey: "offline",
			maxRetries: 1,
			fetch: async () => {
				attempts++;
				return new Response("data: {}\n\n", { headers: { "content-type": "text/event-stream" } });
			},
			async onResponse({ status }) {
				observed.push(status);
				if (observed.length === 1) throw mode === "a string" ? failure.message : failure;
			},
		}).result();
		expect({ attempts, observed }).toEqual({ attempts: 1, observed: [200] });
		expect(result).toMatchObject({
			stopReason: "error",
			errorMessage: expect.stringContaining("Response observer failed with HTTP 503"),
		});
		expect(isRetryableAssistantError(structuredClone(result))).toBe(false);
	});
}

test("an assistant retry policy cannot replay a successful Mistral POST after an observer error", async () => {
	let attempts = 0;
	const result = await retryAssistantCall(
		() =>
			mistral({ ...base, api: "mistral-conversations" }, context, {
				apiKey: "offline",
				maxRetries: 1,
				fetch: async () => {
					attempts++;
					return new Response('data: {"choices":[{"finish_reason":"stop"}]}\n\n');
				},
				onResponse() {
					if (attempts === 1) throw observerFailure();
				},
			}).result(),
		{ enabled: true, maxRetries: 1, baseDelayMs: 0 },
		undefined,
	);
	expect({ attempts, stopReason: result.stopReason }).toEqual({ attempts: 1, stopReason: "error" });
});

test.each(["throw", "timeout"])("a classifier stops after an onResponse %s", async (mode) => {
	const failure = observerFailure();
	let attempts = 0;
	const request = postClassifierRequest(
		"local",
		new URL(base.baseUrl),
		{ ...base, type: "classifier", api: "openai-decisions" },
		{},
		{
			apiKey: "offline",
			maxRetries: 1,
			...(mode === "timeout" && { timeoutMs: 10 }),
			fetch: async () => {
				attempts++;
				return Response.json({});
			},
			onResponse() {
				if (attempts > 1) return;
				if (mode === "timeout") return new Promise<void>(() => {});
				throw failure;
			},
		},
	);
	if (mode === "timeout")
		await expect(request).rejects.toMatchObject({ name: "TimeoutError", message: "Request timed out after 10ms" });
	else await expect(request).rejects.toBe(failure);
	expect(attempts).toBe(1);
});

test.each(requests)("%s releases a late response from a transport that ignores abort", async (_name, run) => {
	const controller = new AbortController();
	const opened = Promise.withResolvers<void>();
	const delivery = Promise.withResolvers<Response>();
	let cancelled = 0;
	const pending = run({
		apiKey: "offline",
		maxRetries: 0,
		signal: controller.signal,
		fetch: async () => {
			opened.resolve();
			return delivery.promise;
		},
	});
	await opened.promise;
	controller.abort();
	const timeout = setTimeout(() => delivery.resolve(new Response(null, { status: 503 })), 1000);
	try {
		expect((await pending).stopReason).toBe("aborted");
	} finally {
		clearTimeout(timeout);
		delivery.resolve(
			new Response(
				new ReadableStream({
					cancel: () => {
						cancelled++;
					},
				}),
			),
		);
	}
	await new Promise<void>((resolve) => setImmediate(resolve));
	expect(cancelled).toBe(1);
});

test.each(requests)(
	"%s cancels an error body stalled mid-read",
	async (_name, run) => {
		const controller = new AbortController();
		const reading = Promise.withResolvers<void>();
		const cleanup = Promise.withResolvers<void>();
		let cancelled = 0;
		const body = new ReadableStream<Uint8Array>(
			{
				pull() {
					reading.resolve();
				},
				cancel() {
					cancelled++;
					return cleanup.promise;
				},
			},
			{ highWaterMark: 0 },
		);
		const pending = run({
			apiKey: "offline",
			signal: controller.signal,
			maxRetries: 0,
			fetch: async () => new Response(body, { status: 403 }),
		});
		await reading.promise;
		controller.abort();
		try {
			const result = await Promise.race([pending, new Promise<void>((resolve) => setImmediate(resolve))]);
			expect(result).toMatchObject({ stopReason: "aborted" });
			expect({ cancelled, locked: body.locked }).toEqual({ cancelled: 1, locked: false });
		} finally {
			cleanup.resolve();
			await pending;
		}
	},
	1500,
);

test.each(sdkProviders)("%s releases its body after cancelling a stalled successful stream", async (_name, run) => {
	const controller = new AbortController();
	const reading = Promise.withResolvers<void>();
	let cancelled = 0;
	const body = new ReadableStream<Uint8Array>(
		{
			pull() {
				reading.resolve();
			},
			cancel() {
				cancelled++;
			},
		},
		{ highWaterMark: 0 },
	);
	const stream = run({
		apiKey: "offline",
		signal: controller.signal,
		maxRetries: 0,
		fetch: async () => new Response(body, { headers: { "content-type": "text/event-stream" } }),
	});
	await reading.promise;
	controller.abort();
	expect(await Promise.race([stream.result(), new Promise<void>((resolve) => setImmediate(resolve))])).toMatchObject({
		stopReason: "aborted",
	});
	expect({ cancelled, locked: body.locked }).toEqual({ cancelled: 1, locked: false });
});

test.each(sdkProviders)("%s releases caller listeners after HTTP rejection", async (_name, run) => {
	const controller = new AbortController();
	const result = await run({
		apiKey: "offline",
		signal: controller.signal,
		maxRetries: 0,
		fetch: async () => new Response('{"error":{"message":"offline"}}', { status: 403 }),
	}).result();
	expect(result.stopReason).toBe("error");
	expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
});

test.each(sdkProviders)("%s stops waiting at the configured header timeout", async (_name, run) => {
	const delivery = Promise.withResolvers<Response>();
	let cancelled = 0;
	let attempts = 0;
	const request = run({
		apiKey: "offline",
		maxRetries: 0,
		timeoutMs: 10,
		fetch: async () => {
			attempts++;
			return delivery.promise;
		},
	}).result();
	const timeout = setTimeout(() => delivery.resolve(new Response("late", { status: 503 })), 1000);
	try {
		expect(await request).toMatchObject({
			stopReason: "error",
			errorMessage: expect.stringMatching(/tim(e|ed) ?out/i),
		});
	} finally {
		clearTimeout(timeout);
		delivery.resolve(
			new Response(
				new ReadableStream({
					cancel() {
						cancelled++;
					},
				}),
			),
		);
	}
	await new Promise<void>((resolve) => setImmediate(resolve));
	expect({ attempts, cancelled }).toEqual({ attempts: 1, cancelled: 1 });
});

for (const hook of ["onResponse", "onProviderStreamEvent"] as const) {
	test.each(chatProviders)(`%s stops waiting for a pending ${hook} when cancelled`, async (name, run) => {
		const controller = new AbortController();
		const entered = Promise.withResolvers<void>(),
			observer = Promise.withResolvers<void>();
		const frames: Record<typeof name, string> = {
			Anthropic: 'event: message_stop\ndata: {"type":"message_stop"}',
			Google: 'data: {"candidates":[{"content":{"parts":[{"text":"hello"}]}}]}',
			Vertex: 'data: {"candidates":[{"content":{"parts":[{"text":"hello"}]}}]}',
			"OpenAI completions": 'data: {"id":"chat","choices":[{"delta":{"content":"hello"}}]}',
			"OpenAI responses": 'data: {"type":"response.created","response":{"id":"reply"}}',
			Azure: 'data: {"type":"response.created","response":{"id":"reply"}}',
			"Google interactions": 'data: {"event_type":"interaction.completed","interaction":{"status":"completed"}}',
			Mistral: 'data: {"choices":[{"delta":{"content":"hello"}}]}',
			"Subscription SSE": 'data: {"type":"response.created","response":{"id":"reply"}}',
			"tome messages": 'data: {"type":"start"}',
		};
		let cancelled = 0;
		const body = new ReadableStream<Uint8Array>({
			start(stream) {
				stream.enqueue(new TextEncoder().encode(`${frames[name]}\n\n`));
			},
			cancel() {
				cancelled++;
			},
		});
		const request = run({
			apiKey: "offline",
			signal: controller.signal,
			maxRetries: 0,
			fetch: async () => new Response(body, { headers: { "content-type": "text/event-stream" } }),
			[hook]() {
				entered.resolve();
				return observer.promise;
			},
		}).result();
		await entered.promise;
		controller.abort();
		try {
			const result = await Promise.race([request, new Promise<void>((resolve) => setImmediate(resolve))]);
			expect(result).toMatchObject({ stopReason: "aborted" });
			expect({ cancelled, locked: body.locked }).toEqual({ cancelled: 1, locked: false });
		} finally {
			observer.resolve();
			await request;
		}
	});
}
