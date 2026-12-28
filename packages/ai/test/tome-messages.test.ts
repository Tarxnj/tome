import { describe, expect, it, vi } from "vitest";
import { tomeMessagesApi } from "../src/api/tome/messages.lazy.ts";
import { type TomeMessagesEvent, type TomeMessagesOptions, stream, streamSimple } from "../src/api/tome/messages.ts";
import { envApiKeyAuth } from "../src/auth/methods.ts";
import { createModels, createProvider } from "../src/model-registry.ts";
import type { Model } from "../src/types.ts";
import { isRetryableAssistantError } from "../src/utils/retry.ts";
import { normalizeContext } from "../src/utils/transcript.ts";

const model: Model<"tome-messages"> = {
	id: "test",
	name: "Test",
	api: "tome-messages",
	provider: "remote",
	baseUrl: "https://provider.invalid/v1/",
	reasoning: true,
	input: ["text"],
	contextWindow: 100000,
	maxTokens: 5000,
	cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
};
const context = normalizeContext({ messages: [{ role: "user", content: "hello", timestamp: 1 }] });
const usage = {
	input: 10,
	output: 5,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 15,
	cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0, total: 3 },
};
function response(events: TomeMessagesEvent[]): Response {
	return new Response(events.map((event) => `data: ${JSON.stringify(event)}\r\n\r\n`).join(""), {
		headers: { "content-type": "text/event-stream", "x-request-id": "request-1" },
	});
}

describe("Remote message protocol", () => {
	it("derives a zero reported total from the separate token categories", async () => {
		const result = await stream(model, context, {
			apiKey: "offline",
			fetch: async () => response([{ type: "done", reason: "stop", usage: { ...usage, totalTokens: 0 } }]),
		}).result();
		expect(result.usage).toEqual(usage);
	});

	it("rejects unsafe totals derived from separate usage fields", async () => {
		const counts = { ...usage, input: Number.MAX_SAFE_INTEGER, totalTokens: 0 };
		const result = await stream(model, context, {
			apiKey: "offline",
			fetch: async () => response([{ type: "done", reason: "stop", usage: counts }]),
		}).result();
		expect(result).toMatchObject({ stopReason: "error", usage: { input: 0, output: 0, totalTokens: 0 } });
	});

	it("keeps a cost-only bill on a malformed tool completion", async () => {
		const billed = { ...usage, input: 0, output: 0, totalTokens: 0 };
		const result = await stream(model, context, {
			apiKey: "offline",
			fetch: async () =>
				response([
					{ type: "toolcall_start", contentIndex: 0, id: "x", toolName: "read" },
					{ type: "done", reason: "toolUse", usage: billed },
				]),
		}).result();
		expect(result).toMatchObject({ stopReason: "error", usage: billed });
	});
	it("does not turn malformed deltas or billing data into a successful response", async () => {
		const done = { type: "done", reason: "stop", usage };
		for (const bad of [
			42,
			{},
			{ type: "unknown" },
			{ type: "constructor" },
			{ type: "text_delta", contentIndex: 0, delta: false },
			{ ...done, usage: { ...usage, totalTokens: "15" } },
			{ ...done, usage: { ...usage, cacheRead: -2 } },
			{ ...done, usage: { ...usage, cacheRead: 0.5 } },
			{ ...done, usage: { ...usage, output: Number.MAX_VALUE } },
			{ ...done, usage: { ...usage, cost: { ...usage.cost, total: -1 } } },
			{ ...done, reason: "unknown" },
			{ type: "toolcall_end", contentIndex: 0, toolCall: { type: "toolCall", arguments: null } },
		]) {
			const frames = [{ type: "text_start", contentIndex: 0 }, bad, done];
			const result = await stream(model, context, {
				apiKey: "test",
				fetch: async () =>
					new Response(frames.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""), {
						headers: { "content-type": "text/event-stream" },
					}),
			}).result();
			expect(result.stopReason).toBe("error");
			expect(result.errorMessage).toContain("Invalid tome-messages");
		}
	});

	it("merges model headers before request overrides and suppression", async () => {
		let sent = new Headers();
		const result = await stream(
			{
				...model,
				headers: { "x-model": "selected", "x-override": "model", "x-remove": "model", "user-agent": "model-agent" },
			},
			context,
			{
				apiKey: "fixture",
				headers: { "X-Override": "request", "X-Remove": null },
				fetch: async (_url, init) => {
					sent = new Headers(init?.headers);
					return response([{ type: "done", reason: "stop", usage }]);
				},
			},
		).result();
		expect(result.stopReason).toBe("stop");
		expect(sent.get("x-model")).toBe("selected");
		expect(sent.get("x-override")).toBe("request");
		expect(sent.get("x-remove")).toBeNull();
		expect(sent.get("user-agent")).toBe("model-agent");
	});

	it("ignores JSON null before reporting provider events", async () => {
		const received: unknown[] = [];
		const terminal: TomeMessagesEvent = { type: "done", reason: "stop", usage };
		const result = await stream(model, context, {
			apiKey: "offline",
			fetch: async () =>
				new Response(`data: {"type":"start"}\r\n\r\ndata: null\r\n\r\ndata: ${JSON.stringify(terminal)}\r\n\r\n`),
			onProviderStreamEvent(event) {
				received.push(event);
			},
		}).result();
		expect(received).toEqual([{ type: "start" }, terminal]);
		expect(result.stopReason).toBe("stop");
	});
	it.each(["done", "error"] as const)("accepts a final %s frame without a trailing SSE delimiter", async (type) => {
		const terminal: TomeMessagesEvent =
			type === "done"
				? { type, reason: "stop", usage, responseId: "final-frame" }
				: { type, reason: "error", usage, responseId: "final-frame", errorMessage: "Request refused" };
		const result = await stream(model, context, {
			apiKey: "test",
			fetch: async () =>
				new Response(`data: ${JSON.stringify(terminal)}`, { headers: { "content-type": "text/event-stream" } }),
		}).result();
		expect(result).toMatchObject({
			stopReason: type === "done" ? "stop" : "error",
			responseId: "final-frame",
			usage,
		});
		if (type === "error") expect(result.errorMessage).toBe("Request refused");
	});
	it.each(["done", "error"] as const)("serializes %s events in public message order", async (type) => {
		const terminal: TomeMessagesEvent =
			type === "done"
				? {
						type,
						reason: "stop",
						usage,
						responseId: "result",
						responseModel: "selected",
						providerThinkingLevel: "high",
					}
				: {
						type,
						reason: "error",
						usage,
						errorMessage: "refused",
						responseId: "result",
						responseModel: "selected",
						providerThinkingLevel: "high",
					};
		const releaseTerminal = Promise.withResolvers<void>();
		const source = stream(model, context, {
			apiKey: "test",
			fetch: async () =>
				new Response(
					new ReadableStream({
						async start(controller) {
							const encoder = new TextEncoder();
							controller.enqueue(encoder.encode('data: {"type":"start"}\n\n'));
							await releaseTerminal.promise;
							controller.enqueue(encoder.encode(`data: ${JSON.stringify(terminal)}\n\n`));
							controller.close();
						},
					}),
				),
		});
		const initial = ["role", "content", "api", "provider", "model", "usage", "stopReason", "timestamp"];
		for await (const event of source) {
			if (event.type === "start") {
				releaseTerminal.resolve();
				expect(Object.keys(event.partial)).toEqual(initial);
			}
		}
		expect(Object.keys(await source.result())).toEqual([
			...initial,
			...(type === "error" ? ["errorMessage"] : []),
			"responseId",
			"responseModel",
			"providerThinkingLevel",
			"durationMs",
		]);
	});
	it("serializes local stream failures with the error message before the timestamp", async () => {
		const result = await stream(model, context).result();
		expect(result.stopReason).toBe("error");
		expect(Object.keys(result)).toEqual([
			"role",
			"content",
			"api",
			"provider",
			"model",
			"usage",
			"stopReason",
			"errorMessage",
			"timestamp",
			"durationMs",
		]);
	});
	it("keeps billing data but never dispatches a tool with unfinished arguments", async () => {
		const result = await stream(model, context, {
			apiKey: "test",
			fetch: async () =>
				response([
					{ type: "toolcall_start", contentIndex: 0, id: "a", toolName: "read" },
					{ type: "toolcall_delta", contentIndex: 0, delta: '{"path":' },
					{
						type: "done",
						reason: "toolUse",
						usage,
						responseId: "reply",
						responseModel: "served",
						providerThinkingLevel: "high",
					},
				]),
		}).result();
		expect(result).toMatchObject({
			stopReason: "error",
			usage,
			responseId: "reply",
			responseModel: "served",
			providerThinkingLevel: "high",
		});
	});
	it("rejects nonfinite numbers in nested tool arguments before reporting the final call", async () => {
		const start = { type: "toolcall_start", contentIndex: 0, id: "a", toolName: "read" };
		const end =
			'{"type":"toolcall_end","contentIndex":0,"toolCall":{"type":"toolCall","id":"a","name":"read","arguments":{"limits":[1e999]}}}';
		const done = { type: "done", reason: "toolUse", usage };
		const observed: unknown[] = [];
		const source = stream(model, context, {
			apiKey: "offline",
			fetch: async () =>
				new Response(`data: ${JSON.stringify(start)}\n\ndata: ${end}\n\ndata: ${JSON.stringify(done)}\n\n`),
			onProviderStreamEvent(event) {
				observed.push(event);
			},
		});
		const events = [];
		for await (const event of source) events.push(event.type);
		expect(events).toEqual(["toolcall_start", "error"]);
		expect(observed).toEqual([start]);
		expect((await source.result()).content).toEqual([{ type: "toolCall", id: "a", name: "read", arguments: {} }]);
	});
	it("rejects a duplicate tool completion without changing the first call", async () => {
		const toolCall = { type: "toolCall", id: "a", name: "read", arguments: { path: "file" } } as const;
		const source = stream(model, context, {
			apiKey: "test",
			fetch: async () =>
				response([
					{ type: "toolcall_start", contentIndex: 0, id: toolCall.id, toolName: toolCall.name },
					{ type: "toolcall_end", contentIndex: 0, toolCall },
					{ type: "toolcall_end", contentIndex: 0, toolCall: { ...toolCall, name: "write" } },
					{ type: "done", reason: "toolUse", usage },
				]),
		});
		const completed = [];
		for await (const event of source) if (event.type === "toolcall_end") completed.push(event.toolCall);
		expect(completed).toEqual([toolCall]);
		expect((await source.result()).stopReason).toBe("error");
	});
	it.each([false, true])("rejects a new block over a tool call (completed=%s)", async (completed) => {
		const toolCall = { type: "toolCall", id: "a", name: "read", arguments: {} } as const;
		const start = { type: "toolcall_start", contentIndex: 0, id: toolCall.id, toolName: toolCall.name } as const;
		const end = { type: "toolcall_end", contentIndex: 0, toolCall } as const;
		for (const replacement of [
			start,
			{ type: "text_start", contentIndex: 0 },
			{ type: "thinking_start", contentIndex: 0 },
		] as const) {
			const source = stream(model, context, {
				apiKey: "test",
				fetch: async () =>
					response([
						start,
						...(completed ? [end] : []),
						replacement,
						...(replacement.type === "toolcall_start" ? [end] : []),
						{ type: "done", reason: "toolUse", usage },
					]),
			});
			const calls = [];
			for await (const event of source) if (event.type === "toolcall_end") calls.push(event.toolCall);
			expect(calls).toEqual(completed ? [toolCall] : []);
			expect(await source.result()).toMatchObject({ stopReason: "error", content: [toolCall] });
		}
	});
	it("preserves a completed call when a late argument chunk arrives", async () => {
		const toolCall = { type: "toolCall", id: "finished", name: "lookup", arguments: { value: 7 } } as const;
		const source = stream(model, context, {
			apiKey: "test",
			fetch: async () =>
				response([
					{ type: "toolcall_start", contentIndex: 0, id: toolCall.id, toolName: toolCall.name },
					{ type: "toolcall_end", contentIndex: 0, toolCall },
					{ type: "toolcall_delta", contentIndex: 0, delta: "late" },
					{ type: "done", reason: "toolUse", usage },
				]),
		});
		const types: string[] = [];
		for await (const event of source) types.push(event.type);
		expect(types).toEqual(["toolcall_start", "toolcall_end", "toolcall_delta", "done"]);
		expect(await source.result()).toMatchObject({ stopReason: "toolUse", usage, content: [toolCall] });
	});
	it("rejects invalid block addresses before indexing the public content array", async () => {
		for (const event of [
			{ type: "text_start", contentIndex: "__proto__" },
			{ type: "text_start", contentIndex: 4294967000 },
			{ type: "text_start", contentIndex: -1 },
			{ type: "text_start", contentIndex: 0.5 },
			{ type: "text_delta", contentIndex: 0, delta: "late" },
		]) {
			const result = await stream(model, context, {
				apiKey: "test",
				fetch: async () =>
					new Response(`data: ${JSON.stringify(event)}\n\n`, { headers: { "content-type": "text/event-stream" } }),
			}).result();
			expect(result).toMatchObject({ stopReason: "error", content: [] });
			expect(result.errorMessage).toContain("Invalid contentIndex");
		}
	});
	it("keeps the selected credential when the payload callback changes options", async () => {
		let authorization: string | null = null;
		const options: TomeMessagesOptions = {
			apiKey: "selected-key",
			onPayload() {
				options.apiKey = "later-key";
			},
			fetch: async (_url, init) => {
				authorization = new Headers(init?.headers).get("authorization");
				return response([{ type: "done", reason: "stop", usage }]);
			},
		};
		const result = await stream(model, context, options).result();
		expect(result.stopReason).toBe("stop");
		expect(authorization).toBe("Bearer selected-key");
	});
	it("converts signatures and arguments while preserving terminal usage and rewrite details", async () => {
		const raw: TomeMessagesEvent[] = [
			{ type: "start" },
			{ type: "thinking_start", contentIndex: 0 },
			{ type: "thinking_delta", contentIndex: 0, delta: "consider" },
			{ type: "thinking_end", contentIndex: 0, content: "consider", contentSignature: "signed", redacted: false },
			{ type: "toolcall_start", contentIndex: 1, id: "a", toolName: "read" },
			{ type: "toolcall_delta", contentIndex: 1, delta: '{"path":' },
			{ type: "toolcall_delta", contentIndex: 1, delta: '"a"}' },
			{
				type: "toolcall_end",
				contentIndex: 1,
				toolCall: { type: "toolCall", id: "a", name: "read", arguments: { path: "a" } },
			},
			{
				type: "done",
				reason: "toolUse",
				usage,
				responseId: "response-1",
				providerThinkingLevel: "high",
				rewrite: {
					policyId: "rule",
					policyVersion: 1,
					changed: true,
					tokenCountChange: -1,
					messageCountChange: 0,
					systemPromptChanged: false,
				},
			},
		];
		const observed: unknown[] = [];
		const result = await stream(model, context, {
			apiKey: "test",
			fetch: async () => response(raw),
			onProviderStreamEvent: (event) => {
				observed.push(event);
			},
		}).result();
		expect(observed).toEqual(raw);
		expect(result).toMatchObject({
			stopReason: "toolUse",
			responseId: "response-1",
			providerThinkingLevel: "high",
			usage,
			content: [
				{ type: "thinking", thinking: "consider", thinkingSignature: "signed", redacted: false },
				{ type: "toolCall", id: "a", name: "read", arguments: { path: "a" } },
			],
			diagnostics: [{ type: "tome_messages_rewrite", details: { policyId: "rule", changed: true } }],
		});
	});
	it("runs through Models and the lazy adapter, with backend-owned defaults left unset", async () => {
		const models = createModels();
		models.setProvider(
			createProvider({
				id: "remote",
				models: [model],
				api: tomeMessagesApi(),
				auth: { apiKey: envApiKeyAuth("Remote key", []) },
			}),
		);
		let body = "",
			url = "";
		const result = await models.completeSimple(
			model,
			{ messages: context.messages },
			{
				apiKey: "test",
				env: {},
				sessionId: "session-1",
				fetch: async (input, init) => {
					body = String(init?.body);
					url = String(input);
					return response([
						{ type: "text_start", contentIndex: 0 },
						{ type: "text_end", contentIndex: 0, content: "answer", contentSignature: "signed" },
						{ type: "done", reason: "stop", usage },
					]);
				},
			},
		);
		expect(result.content).toEqual([{ type: "text", text: "answer", textSignature: "signed" }]);
		expect(url).toBe("https://provider.invalid/v1/messages");
		expect(JSON.parse(body)).toEqual({ model: "test", context, options: { sessionId: "session-1" } });
	});
	it("retains structured HTTP diagnostics and bounds plain diagnostic bodies", async () => {
		const structured = await stream(model, context, {
			apiKey: "test",
			fetch: async () =>
				Response.json(
					{ error: { message: "denied", code: "blocked", details: { policy: "one" } } },
					{ status: 403 },
				),
		}).result();
		expect(structured).toMatchObject({
			stopReason: "error",
			errorMessage: "403 : denied (blocked)",
			diagnostics: [
				{
					type: "tome_messages_response_failure",
					details: { status: 403, error: { code: "blocked", details: { policy: "one" } } },
				},
			],
		});
		const plain = await stream(model, context, {
			apiKey: "test",
			fetch: async () => new Response("x".repeat(9000), { status: 500 }),
		}).result();
		expect(plain.stopReason).toBe("error");
		expect(plain.diagnostics?.[0]?.details?.body).toBe(`${"x".repeat(8192)}…`);
	});
	it("preserves a backend error's partial content and billed usage", async () => {
		const result = await streamSimple(model, context, {
			apiKey: "test",
			fetch: async () =>
				response([
					{ type: "text_start", contentIndex: 0 },
					{ type: "text_delta", contentIndex: 0, delta: "partial" },
					{ type: "error", reason: "error", errorMessage: "backend failed", usage },
				]),
		}).result();
		expect(result).toMatchObject({
			stopReason: "error",
			errorMessage: "backend failed",
			content: [{ type: "text", text: "partial" }],
			usage,
		});
	});
	it("returns errors on early EOF and caller cancellation", async () => {
		const ended = await stream(model, context, {
			apiKey: "test",
			fetch: async () => response([{ type: "start" }]),
		}).result();
		expect(ended).toMatchObject({
			stopReason: "error",
			errorMessage: "remote stream ended without a terminal event",
		});
		const controller = new AbortController();
		controller.abort();
		let requests = 0;
		const aborted = await stream(model, context, {
			apiKey: "test",
			signal: controller.signal,
			fetch: async (_url, init) => {
				requests++;
				init?.signal?.throwIfAborted();
				return response([]);
			},
		}).result();
		expect(requests).toBe(0);
		expect(aborted).toMatchObject({ stopReason: "aborted", errorMessage: expect.stringMatching(/abort/i) });
	});
});

it("preserves a reported response model on both terminal event kinds", async () => {
	for (const terminal of [
		{ type: "done", reason: "stop", usage },
		{ type: "error", reason: "error", usage, errorMessage: "stopped" },
	] satisfies TomeMessagesEvent[]) {
		const event = { ...terminal, responseModel: "served-model" };
		const result = await stream(model, context, {
			apiKey: "local",
			fetch: async () => response([event]),
		}).result();
		expect(result.model).toBe("test");
		expect(result.responseModel).toBe("served-model");
		const absent = await stream(model, context, {
			apiKey: "local",
			fetch: async () => response([terminal]),
		}).result();
		expect(absent).not.toHaveProperty("responseModel");
	}
});

it("honors timeoutMs and retries transient 5xx responses according to maxRetries", async () => {
	let sawAbortedSignal = false;
	const timedOut = await stream(model, context, {
		apiKey: "test",
		timeoutMs: 10,
		fetch: async (_url, init) =>
			new Promise<Response>((resolve, reject) => {
				const timer = setTimeout(() => resolve(response([{ type: "done", reason: "stop", usage }])), 150);
				init?.signal?.addEventListener(
					"abort",
					() => {
						sawAbortedSignal = true;
						clearTimeout(timer);
						reject(init.signal?.reason ?? new Error("aborted"));
					},
					{ once: true },
				);
			}),
	}).result();
	expect(sawAbortedSignal).toBe(true);
	expect(timedOut.stopReason).toBe("error");
	expect(timedOut.errorMessage).toContain("timed out after 10ms");

	let attempts = 0;
	const retried = await stream(model, context, {
		apiKey: "test",
		maxRetries: 1,
		maxRetryDelayMs: 500,
		fetch: async () => {
			attempts++;
			if (attempts === 1) {
				return new Response(JSON.stringify({ error: { message: "overloaded" } }), {
					status: 503,
					statusText: "Service Unavailable",
					headers: { "content-type": "application/json", "retry-after-ms": "1" },
				});
			}
			return response([{ type: "done", reason: "stop", usage }]);
		},
	}).result();
	expect(attempts).toBe(2);
	expect(retried.stopReason).toBe("stop");
});

it("rejects deltas and endings for a different type of content block before a terminal success", async () => {
	const frames: TomeMessagesEvent[] = [
		{ type: "text_delta", contentIndex: 0, delta: "late" },
		{ type: "thinking_delta", contentIndex: 0, delta: "late" },
		{ type: "toolcall_delta", contentIndex: 0, delta: "{}" },
		{ type: "text_end", contentIndex: 0, content: "late" },
		{ type: "thinking_end", contentIndex: 0, content: "late" },
		{ type: "toolcall_end", contentIndex: 0, toolCall: { type: "toolCall", id: "x", name: "read", arguments: {} } },
	];
	for (const frame of frames) {
		const kind = frame.type.startsWith("text_") ? "thinking" : "text";
		const result = await stream(model, context, {
			apiKey: "test",
			fetch: async () =>
				response([
					{ type: kind === "text" ? "text_start" : "thinking_start", contentIndex: 0 },
					frame,
					{ type: "done", reason: "stop", usage },
				]),
		}).result();
		expect(result.stopReason).toBe("error");
		expect(result.errorMessage).toContain(`${frame.type} for ${kind} block at 0`);
		expect(result.content).toEqual([{ type: kind, [kind]: "" }]);
	}
});

it("rejects invalid timeouts before sending a request", async () => {
	for (const timeoutMs of [-1, Number.NaN, Infinity]) {
		const result = await stream(model, context, {
			apiKey: "test",
			timeoutMs,
			fetch: async () => {
				throw new Error("unexpected request");
			},
		}).result();
		expect(result).toMatchObject({ stopReason: "error", errorMessage: `Invalid timeoutMs: ${timeoutMs}` });
	}
});

it.each(["headers", "onResponse"])("discards a successful response when the deadline expires at %s", async (phase) => {
	const deadline = new AbortController();
	const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(deadline.signal);
	const late = response([{ type: "done", reason: "stop", usage }]);
	const onProviderStreamEvent = vi.fn();
	try {
		const result = await stream(model, context, {
			apiKey: "fixture",
			timeoutMs: 50,
			fetch: () => {
				const headers = Promise.resolve(late);
				if (phase === "headers") void headers.then(() => queueMicrotask(() => deadline.abort()));
				return headers;
			},
			...(phase === "onResponse" && { onResponse: () => deadline.abort() }),
			onProviderStreamEvent,
		}).result();
		expect(result).toMatchObject({ stopReason: "error", errorMessage: "remote request timed out after 50ms" });
		expect(isRetryableAssistantError(result)).toBe(phase === "headers");
		expect(onProviderStreamEvent).not.toHaveBeenCalled();
		expect(late.bodyUsed).toBe(true);
	} finally {
		timeout.mockRestore();
	}
});

it("releases late bodies when the timeout wins before or during response inspection", async () => {
	for (const phase of ["fetch", "inspect"]) {
		const cancelled = Promise.withResolvers<void>();
		const res = new Response(new ReadableStream({ cancel: () => cancelled.resolve() }));
		const delay = () => new Promise<void>((resolve) => setTimeout(resolve, 20));
		const result = await stream(model, context, {
			apiKey: "test",
			timeoutMs: 1,
			maxRetries: 0,
			fetch: async () => {
				if (phase === "fetch") await delay();
				return res;
			},
			onResponse: async () => {
				if (phase === "inspect") await delay();
			},
		}).result();
		expect(result.stopReason).toBe("error");
		expect(result.errorMessage).toContain("timed out");
		expect(isRetryableAssistantError(result)).toBe(phase === "fetch");
		await cancelled.promise;
	}
});

it("allows a proxy to suppress all default headers", async () => {
	const send = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
		expect([...new Headers(init?.headers)]).toEqual([]);
		return response([{ type: "done", reason: "stop", usage }]);
	});
	const result = await stream(model, context, {
		apiKey: "fixture",
		fetch: send,
		headers: { authorization: null, "user-agent": null, accept: null, "content-type": null },
	}).result();
	expect(send).toHaveBeenCalledOnce();
	expect(result.stopReason).toBe("stop");
});

it("rejects a delta after a consumer removes its draft block", async () => {
	const ready = Promise.withResolvers<void>();
	const result = stream(model, context, {
		apiKey: "fixture",
		fetch: async () =>
			response([
				{ type: "text_start", contentIndex: 0 },
				{ type: "text_delta", contentIndex: 0, delta: "late" },
			]),
		onProviderStreamEvent: async (event) => {
			if (typeof event === "object" && event !== null && "type" in event && event.type === "text_delta")
				await ready.promise;
		},
	});
	for await (const event of result)
		if (event.type === "text_start") {
			Reflect.deleteProperty(event.partial.content, "0");
			ready.resolve();
		}
	expect(await result.result()).toMatchObject({
		stopReason: "error",
		errorMessage: expect.stringContaining("text_delta for missing block at 0"),
	});
});
