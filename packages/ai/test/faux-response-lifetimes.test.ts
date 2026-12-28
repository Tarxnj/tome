import { expectPresent } from "../../../test/expect-present.ts";
import { expect, test } from "vitest";
import { createModels } from "../src/model-registry.ts";
import { fauxAssistantMessage, fauxProvider, type FauxContentBlock } from "../src/providers/faux.ts";
import { normalizeContext } from "../src/utils/transcript.ts";

const context = normalizeContext({ messages: [] });
const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

test("cancelling while the scripted response resolves emits only an aborted terminal event", async () => {
	const provider = fauxProvider(),
		cancel = new AbortController(),
		entered = Promise.withResolvers<void>(),
		release = Promise.withResolvers<void>();
	provider.setResponses([
		async () => {
			entered.resolve();
			await release.promise;
			return fauxAssistantMessage("Must not stream");
		},
	]);
	const source = provider.provider.streamSimple(provider.getModel(), context, { signal: cancel.signal });
	await entered.promise;
	cancel.abort();
	const outcome = await Promise.race([source.result(), nextTurn()]);
	release.resolve();
	expect(outcome).toMatchObject({ stopReason: "aborted" });
	const seen: string[] = [];
	for await (const event of source) seen.push(event.type);
	expect(seen).toEqual(["error"]);
	expect(await source.result()).toMatchObject({
		stopReason: "aborted",
		content: [],
		errorMessage: "Request was aborted",
	});
	expect(provider.getPendingResponseCount()).toBe(0);
});

test.each(["request", "poll", "cancel"])("aborting a %s stops waiting for its response callback", async (operation) => {
	const provider = fauxProvider({ deferred: { pendingFetches: 1 } });
	const models = createModels();
	models.setProvider(provider.provider);
	const model = provider.getModel();
	provider.setResponses([fauxAssistantMessage("Deferred"), fauxAssistantMessage("Ordinary")]);
	const handle = expectPresent((await models.completeSimple(model, context, { deferred: true })).deferred);
	const entered = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const controller = new AbortController();
	const options = {
		signal: controller.signal,
		onResponse() {
			entered.resolve();
			return release.promise;
		},
	};
	const pending =
		operation === "request"
			? models.completeSimple(model, context, options)
			: operation === "poll"
				? models.fetchDeferred(model, handle, options)
				: models.cancelDeferred(model, handle, options).catch((error: unknown) => error);
	await entered.promise;
	controller.abort();
	const outcome = await Promise.race([pending, nextTurn()]);
	release.resolve();
	if (operation === "cancel") expect(outcome).toBe(controller.signal.reason);
	else expect(outcome).toMatchObject({ stopReason: "aborted", content: [] });
	if (operation === "poll") expect((await models.fetchDeferred(model, handle)).stopReason).toBe("deferred");
});

test("aborting one poll leaves the shared response available to another poll", async () => {
	const provider = fauxProvider();
	const models = createModels();
	models.setProvider(provider.provider);
	const model = provider.getModel();
	const entered = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	let calls = 0;
	provider.setResponses([
		async () => {
			calls++;
			entered.resolve();
			await release.promise;
			return fauxAssistantMessage("Shared");
		},
	]);
	const handle = expectPresent((await models.completeSimple(model, context, { deferred: true })).deferred);
	const controller = new AbortController();
	const first = models.fetchDeferred(model, handle, { signal: controller.signal });
	await entered.promise;
	const second = models.fetchDeferred(model, handle);
	controller.abort();
	const outcome = await Promise.race([first, nextTurn()]);
	release.resolve();
	expect(outcome).toMatchObject({ stopReason: "aborted", content: [] });
	expect(await second).toMatchObject({ stopReason: "stop", content: [{ type: "text", text: "Shared" }] });
	expect(await models.fetchDeferred(model, handle)).toEqual(await second);
	expect(calls).toBe(1);
	expect(provider.state.cancelledDeferred).toEqual([]);
});

test("cancellation at each launch microtask preserves a content prefix and exactly one terminal event", async () => {
	const blocks: FauxContentBlock[] = [
		{ type: "text", text: "First" },
		{ type: "thinking", thinking: "Checked" },
		{ type: "text", text: "Last" },
	];
	const endings = new Set<string>();
	for (let delay = 0; delay <= 32; delay++) {
		const provider = fauxProvider({ tokenSize: { min: 100, max: 100 } }),
			cancel = new AbortController(),
			cancelled = Promise.withResolvers<void>();
		provider.setResponses([fauxAssistantMessage(blocks)]);
		const source = provider.provider.streamSimple(provider.getModel(), context, {
			signal: cancel.signal,
			onResponse() {
				let remaining = delay;
				const advance = () => {
					if (remaining-- > 0) queueMicrotask(advance);
					else {
						cancel.abort();
						cancelled.resolve();
					}
				};
				queueMicrotask(advance);
			},
		});
		const events: string[] = [];
		for await (const event of source) events.push(event.type);
		const result = await source.result();
		await cancelled.promise;
		endings.add(result.stopReason);
		expect(
			events.filter((type) => type === "done" || type === "error"),
			`terminal at microtask ${delay}`,
		).toEqual([result.stopReason === "aborted" ? "error" : "done"]);
		expect(result.content.length).toBeLessThanOrEqual(blocks.length);
		for (const [index, block] of result.content.entries()) {
			const original = expectPresent(blocks[index]);
			expect(block.type).toBe(original.type);
			if (block.type === "text" && original.type === "text") expect(original.text.startsWith(block.text)).toBe(true);
			if (block.type === "thinking" && original.type === "thinking")
				expect(original.thinking.startsWith(block.thinking)).toBe(true);
		}
		if (result.stopReason === "stop") expect(result.content).toEqual(blocks);
	}
	expect(endings).toEqual(new Set(["aborted", "stop"]));
});

test("an imported scripted response without usage or time receives fresh metadata", async () => {
	const provider = fauxProvider();
	const { usage: _usage, timestamp: _timestamp, ...scripted } = fauxAssistantMessage("Ready");
	Reflect.apply(provider.setResponses, provider, [[scripted]]);
	const before = Date.now();
	const result = await provider.provider.streamSimple(provider.getModel(), context).result();
	expect(result.timestamp).toBeGreaterThanOrEqual(before);
	expect(result.timestamp).toBeLessThanOrEqual(Date.now());
	expect(result).toMatchObject({
		stopReason: "stop",
		content: [{ type: "text", text: "Ready" }],
		usage: { input: 0, output: 2, cacheRead: 0, cacheWrite: 0, totalTokens: 2 },
	});
	expect(scripted).not.toHaveProperty("usage");
	expect(scripted).not.toHaveProperty("timestamp");
});

test.each([
	{ block: { type: "text", text: "Complete" }, prefix: "text" },
	{ block: { type: "thinking", thinking: "Checked" }, prefix: "thinking" },
	{ block: { type: "toolCall", id: "call", name: "inspect", arguments: {} }, prefix: "toolcall" },
] satisfies { block: FauxContentBlock; prefix: string }[])(
	"cancelling after a completed $prefix block preserves it and stops the next block's text",
	async ({ block, prefix }) => {
		const provider = fauxProvider({ tokensPerSecond: 1000, tokenSize: { min: 100, max: 100 } }),
			cancel = new AbortController();
		provider.setResponses([fauxAssistantMessage([block, { type: "text", text: "Must not start" }])]);
		const source = provider.provider.streamSimple(provider.getModel(), context, { signal: cancel.signal });
		const seen: string[] = [];
		for await (const event of source) {
			seen.push(event.type);
			if (event.type === `${prefix}_delta`) cancel.abort();
		}
		expect(seen).toEqual(["start", `${prefix}_start`, `${prefix}_delta`, `${prefix}_end`, "text_start", "error"]);
		expect(await source.result()).toMatchObject({
			stopReason: "aborted",
			content: [block, { type: "text", text: "" }],
			errorMessage: "Request was aborted",
		});
		expect(provider.getPendingResponseCount()).toBe(0);
	},
);

test("default deferred execution resolves on the first fetch and reuses its saved response", async () => {
	const provider = fauxProvider(),
		model = provider.getModel();
	let resolutions = 0;
	provider.setResponses([
		() => {
			resolutions++;
			return fauxAssistantMessage("Ready", { responseId: "saved-response", timestamp: 0 });
		},
	]);
	const pending = await provider.provider.streamSimple(model, context, { deferred: true }).result();
	if (pending.stopReason !== "deferred" || !pending.deferred) throw new Error("Expected a deferred handle");
	expect(pending.deferred).not.toHaveProperty("pollAfterMs");
	expect(resolutions).toBe(0);
	const fetch = provider.provider.fetchDeferred;
	if (!fetch) throw new Error("The provider must support fetching deferred work");
	const first = await fetch(model, pending.deferred).result();
	const repeated = await fetch(model, pending.deferred).result();
	expect(first).toMatchObject({
		stopReason: "stop",
		content: [{ type: "text", text: "Ready" }],
		responseId: "saved-response",
		timestamp: 0,
	});
	expect(repeated).toEqual(first);
	expect(resolutions).toBe(1);
	expect(provider.state).toEqual({ callCount: 1, deferredFetchCount: 2, cancelledDeferred: [] });
});

test("a scripted error keeps its output, response identity and original timestamp", async () => {
	const provider = fauxProvider();
	provider.setResponses([
		fauxAssistantMessage("Declined", {
			stopReason: "error",
			errorMessage: "Request declined",
			responseId: "refused-response",
			timestamp: 0,
		}),
	]);
	const source = provider.provider.streamSimple(provider.getModel(), context);
	const endings: string[] = [];
	for await (const event of source) if (event.type === "error" || event.type === "done") endings.push(event.type);
	expect(endings).toEqual(["error"]);
	expect(await source.result()).toMatchObject({
		stopReason: "error",
		content: [{ type: "text", text: "Declined" }],
		errorMessage: "Request declined",
		responseId: "refused-response",
		timestamp: 0,
	});
});

test("a returned deferred handle is detached from the stored job and belongs to one model", async () => {
	const provider = fauxProvider({
		models: [{ id: "first", inputLimits: { images: { maxPerRequest: 3 } } }, { id: "second" }],
	});
	const model = provider.getModel();
	expect(model.inputLimits?.images?.maxPerRequest).toBe(3);
	provider.setResponses([fauxAssistantMessage("original")]);
	const models = createModels();
	models.setProvider(provider.provider);
	const handle = expectPresent((await models.completeSimple(model, context, { deferred: true })).deferred);
	const original = { ...handle };
	const other = expectPresent(provider.getModel("second"));
	handle.modelId = other.id;
	await models.cancelDeferred(other, handle);
	expect(await models.fetchDeferred(other, original)).toMatchObject({ stopReason: "error" });
	expect(await models.fetchDeferred(model, original)).toMatchObject({
		stopReason: "stop",
		content: [{ text: "original" }],
	});
});
test("cancelling during an active deferred resolution prevents success from arriving later", async () => {
	const provider = fauxProvider(),
		model = provider.getModel(),
		models = createModels();
	models.setProvider(provider.provider);
	const started = Promise.withResolvers<void>(),
		finish = Promise.withResolvers<void>();
	provider.setResponses([
		async () => {
			started.resolve();
			await finish.promise;
			return fauxAssistantMessage("late");
		},
	]);
	const handle = expectPresent((await models.completeSimple(model, context, { deferred: true })).deferred);
	const pending = models.fetchDeferred(model, handle);
	await started.promise;
	await models.cancelDeferred(model, handle);
	finish.resolve();
	expect(await pending).toMatchObject({ stopReason: "error", errorMessage: expect.stringContaining("cancelled") });
});
