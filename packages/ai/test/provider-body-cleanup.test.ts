import { getEventListeners } from "node:events";
import { clearTimeout, setTimeout } from "node:timers";
import { expect, test } from "vitest";
import { stream as anthropic } from "../src/api/anthropic/messages.ts";
import { stream as tome } from "../src/api/tome/messages.ts";
import { stream as subscription } from "../src/api/openai/codex-responses.ts";
import { stream as google } from "../src/api/google/interactions.ts";
import { stream as mistral } from "../src/api/mistral/chat-completions.ts";
import { stream as completions } from "../src/api/openai/chat-completions.ts";
import { stream as responses } from "../src/api/openai/responses.ts";
import { classify } from "../src/api/openai/decisions.ts";
import { generateImages } from "../src/api/openrouter/chat-images.ts";
import { fauxAssistantMessage } from "../src/providers/faux.ts";
import type { Model, StreamOptions } from "../src/types.ts";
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
	google({ ...base, api: "google-interactions" }, context, {
		...options,
		headers: { authorization: "Bearer local-test" },
	});

test.each([
	["Subscription SSE", subscriptionStream],
	["Google interactions", googleStream],
	["Mistral", (options: StreamOptions) => mistral({ ...base, api: "mistral-conversations" }, context, options)],
	[
		"OpenAI completions",
		(options: StreamOptions) => completions({ ...base, api: "openai-completions" }, context, options),
	],
	["OpenAI responses", (options: StreamOptions) => responses({ ...base, api: "openai-responses" }, context, options)],
] as const)("%s cancels its unfinished body when onResponse throws", async (_name, run) => {
	let cancelled = 0;
	const body = new ReadableStream<Uint8Array>({
		cancel() {
			cancelled++;
		},
	});
	const result = await run({
		apiKey: "offline",
		maxRetries: 0,
		fetch: async () => new Response(body),
		onResponse() {
			throw new Error("Local observer failed");
		},
	}).result();
	await new Promise<void>((resolve) => setImmediate(resolve));
	expect(result).toMatchObject({ stopReason: "error", errorMessage: "Local observer failed" });
	expect({ cancelled, locked: body.locked }).toEqual({ cancelled: 1, locked: false });
});

test.each(["images", "classifier"] as const)(
	"%s cancels its unfinished JSON body when onResponse throws",
	async (kind) => {
		let cancelled = 0;
		const body = new ReadableStream<Uint8Array>({
			cancel() {
				cancelled++;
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
		const result =
			kind === "images"
				? await generateImages(
						{ ...base, type: "image", api: "openrouter-chat-images", output: ["image"] },
						{ input: [{ type: "text", text: "Draw" }] },
						options,
					)
				: await classify(
						{ ...base, type: "classifier", api: "openai-decisions" },
						{ state: {}, questions: {} },
						options,
					);
		await new Promise<void>((resolve) => setImmediate(resolve));
		expect(result).toMatchObject({ stopReason: "error", errorMessage: "Local observer failed" });
		expect({ cancelled, locked: body.locked }).toEqual({ cancelled: 1, locked: false });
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
const requests = [
	[
		"Mistral",
		(options: RequestOptions) => mistral({ ...base, api: "mistral-conversations" }, context, options).result(),
	],
	["Subscription SSE", (options: RequestOptions) => subscriptionStream(options).result()],
	["Google interactions", (options: RequestOptions) => googleStream(options).result()],
	["tome messages", (options: RequestOptions) => tome({ ...base, api: "tome-messages" }, context, options).result()],
	[
		"Classifier",
		(options: RequestOptions) =>
			classify({ ...base, type: "classifier", api: "openai-decisions" }, { state: {}, questions: {} }, options),
	],
] as const;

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
		const pending = run({
			apiKey: "offline",
			signal: controller.signal,
			maxRetries: 0,
			fetch: async () => new Response(body, { status: 403 }),
		});
		await reading.promise;
		controller.abort();
		expect((await pending).stopReason).toBe("aborted");
		expect({ cancelled, locked: body.locked }).toEqual({ cancelled: 1, locked: false });
	},
	1500,
);
