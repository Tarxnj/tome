import { expect, it, onTestFinished, vi } from "vitest";
import { fauxAssistantMessage, createAssistantMessageEventStream } from "@tome/ai";
import { createTestHost } from "../../../src/extensions/testing.js";
import { chatModels } from "../../chat/server/model-deadlines.js";
import { ProviderCache } from "../server/prompt-cache.js";

const provider = "anthropic";
it("keeps provider cache controls opt in and clears permission on a changed account", async () => {
	const app = await createTestHost();
	try {
		const { auth } = app.host;
		const update = (id: string, retention: string, warm: boolean) =>
			app.request("/api/ai/prompt-cache", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ provider: id, retention, warm }),
			});
		expect((await update(provider, "short", true)).status).toBe(409);
		await auth.saveApiKey(provider, "fixture");
		const settings = async () => (await auth.getCatalogue()).connections.find((c) => c.id === provider)?.promptCache;
		expect(await settings()).toMatchObject({ warm: false, retention: "short", long: true });
		vi.stubEnv("TOME_CACHE_RETENTION", "long");
		try {
			expect(await settings()).toMatchObject({ warm: false, retention: "long" });
			expect((await update(provider, "short", false)).status).toBe(200);
			expect(await settings()).toMatchObject({ warm: false, retention: "short" });
		} finally {
			vi.unstubAllEnvs();
		}
		expect((await update(provider, "none", true)).status).toBe(400);
		expect((await update(provider, "bad", false)).status).toBe(400);
		expect((await update(provider, "short", true)).status).toBe(200);
		await auth.init();
		expect(await settings()).toMatchObject({ warm: true });
		await auth.saveApiKey(provider, "fixture2");
		expect(await settings()).toMatchObject({ warm: false });
		expect((await update(provider, "long", false)).status).toBe(200);
		expect(await settings()).toMatchObject({ retention: "long" });
		await auth.removeConnection(provider);
		expect(await settings()).toBeUndefined();
	} finally {
		await app.dispose();
	}
});

it("warms only the current account and never repeats tool handling after a cancellation or compaction", async () => {
	const app = await createTestHost();
	const { auth, db } = app.host;
	const hold = vi.fn();
	const cache = new ProviderCache(db.sqlite, auth.models, hold);
	try {
		await auth.saveApiKey(provider, "fixture");
		const model = auth.models.getModels(provider).find((m) => m.promptCache?.short === 300);
		if (!model) throw new Error("Missing cache model");
		const context = { messages: [{ role: "user" as const, content: "long session", timestamp: 2 }] };
		const options = { sessionId: "demo" };
		const reply = fauxAssistantMessage("done");
		reply.usage.input = 1_000_000;
		const served = vi.spyOn(auth.models, "streamSimple").mockImplementation(() => {
			const stream = createAssistantMessageEventStream();
			stream.push({ type: "done", reason: "stop", message: reply });
			return stream;
		});
		const warm = vi.spyOn(auth.models, "completeSimple").mockResolvedValue(reply);
		const models = chatModels(auth.models, cache);
		await auth.setPromptCache(provider, { retention: "short", warm: true });
		await cache.load();
		vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
		const turn = async () => models.streamSimple(model, context, options).result();
		await turn();
		expect(served.mock.calls[0]?.[2]?.cacheRetention).toBe("short");
		expect(hold).toHaveBeenLastCalledWith(Date.now() + 1_800_000);
		await vi.advanceTimersByTimeAsync(270000);
		expect(warm).toHaveBeenCalledTimes(1);
		expect(warm.mock.calls[0]?.[2]).toMatchObject({ maxTokens: 1, toolChoice: "none" });
		await turn();
		await models.completeSimple(model, context, { ...options, cacheRetention: "none" });
		await vi.advanceTimersByTimeAsync(270000);
		expect(warm).toHaveBeenCalledTimes(2);
		await turn();
		await auth.setPromptCache(provider, { retention: "none", warm: false });
		await vi.advanceTimersByTimeAsync(270000);
		expect(warm).toHaveBeenCalledTimes(2);
		await cache.load();
		await turn();
		expect(served.mock.calls.at(-1)?.[2]?.cacheRetention).toBe("none");
	} finally {
		vi.useRealTimers();
		vi.restoreAllMocks();
		await cache.close();
		await app.dispose();
	}
});

async function warmingFixture() {
	const app = await createTestHost();
	onTestFinished(async () => {
		vi.useRealTimers();
		vi.restoreAllMocks();
		await app.dispose();
	});
	const { auth, db } = app.host;
	await auth.saveApiKey(provider, "fixture");
	await auth.setPromptCache(provider, { retention: "short", warm: true });
	const model = auth.models.getModels(provider).find((m) => m.promptCache?.short === 300);
	if (!model) throw new Error("Missing cache model");
	vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
	return { auth, model, db };
}

function captureMessages(modelId: string) {
	const bodies: string[] = [];
	const events = [
		{ type: "message_start", message: { id: "done", model: modelId, usage: { input_tokens: 850_000 } } },
		{ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 1 } },
		{ type: "message_stop" },
	];
	vi.spyOn(globalThis, "fetch").mockImplementation(async (_, init) => {
		bodies.push(String(init?.body));
		return new Response(events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join(""), {
			headers: { "content-type": "text/event-stream" },
		});
	});
	return bodies;
}

it("does not keep a warm session after an incomplete stream", async () => {
	const { auth, model } = await warmingFixture();
	const pending = createAssistantMessageEventStream();
	vi.spyOn(auth.models, "streamSimple").mockReturnValue(pending);
	const previous = fauxAssistantMessage("earlier");
	previous.usage.input = 1_000_000;
	const warm = vi.spyOn(auth.models, "completeSimple").mockResolvedValue(previous);
	const turn = auth.cache.stream(model, { messages: [previous] }, { sessionId: "demo" });
	pending.end();
	await expect(turn.result()).rejects.toThrow(/without a result/);
	await vi.advanceTimersByTimeAsync(270_000);
	expect(warm).not.toHaveBeenCalled();
});

it("does not replay an expired first prompt", async () => {
	const { auth, model } = await warmingFixture();
	const context = { messages: [{ role: "user" as const, content: "private", timestamp: 2 }] };
	const reply = fauxAssistantMessage("done");
	reply.usage.input = 1_000_000;
	const warm = vi.spyOn(auth.models, "completeSimple").mockResolvedValue(reply);
	const pending = createAssistantMessageEventStream();
	vi.spyOn(auth.models, "streamSimple").mockReturnValue(pending);
	const turn = auth.cache.stream(model, context, { sessionId: "demo" });
	await vi.advanceTimersByTimeAsync(305_000);
	pending.push({ type: "done", reason: "stop", message: reply });
	await turn.result();
	await vi.advanceTimersByTimeAsync(270_000);
	expect(warm).not.toHaveBeenCalled();
});

it("still sends the original request if the worker cannot snapshot its context", async () => {
	const { auth, model } = await warmingFixture();
	const bodies = captureMessages(model.id);
	const context = {
		messages: [{ role: "user" as const, content: "first", timestamp: 2 }],
		localCallback: () => undefined,
	};
	expect((await auth.cache.stream(model, context, { sessionId: "demo" }).result()).stopReason).toBe("stop");
	await vi.advanceTimersByTimeAsync(270_000);
	expect(bodies).toHaveLength(1);
});

it("never replays the original transcript after an extension changes the outgoing prompt", async () => {
	const { auth, model } = await warmingFixture();
	const bodies = captureMessages(model.id);
	const turn = (edit: boolean) =>
		auth.cache
			.stream(
				model,
				{ messages: [{ role: "user", content: "private phrase", timestamp: 2 }] },
				{
					sessionId: edit ? "private" : "ordinary",
					onPayload(payload) {
						if (edit && payload && typeof payload === "object")
							Reflect.set(payload, "messages", [{ role: "user", content: "public phrase" }]);
						return payload;
					},
				},
			)
			.result();
	expect((await turn(true)).stopReason).toBe("stop");
	expect(bodies[0]).toContain("public phrase");
	expect(bodies[0]).not.toContain("private phrase");
	await vi.advanceTimersByTimeAsync(270_000);
	expect(bodies).toHaveLength(1);
	expect((await turn(false)).stopReason).toBe("stop");
	await vi.advanceTimersByTimeAsync(270_000);
	expect(bodies).toHaveLength(3);
	expect(bodies.at(-1)).toContain('"max_tokens":1');
});

it("never charges a late refresh to a replacement account", async () => {
	const { auth, model } = await warmingFixture();
	const reply = fauxAssistantMessage("done");
	reply.usage.input = 1_000_000;
	reply.usage.cost.total = 0.25;
	const stream = createAssistantMessageEventStream();
	stream.push({ type: "done", reason: "stop", message: reply });
	vi.spyOn(auth.models, "streamSimple").mockReturnValue(stream);
	const gate = Promise.withResolvers<typeof reply>();
	const warm = vi.spyOn(auth.models, "completeSimple").mockReturnValue(gate.promise);
	await auth.cache.stream(model, { messages: [] }, { sessionId: "demo" }).result();
	await vi.advanceTimersByTimeAsync(270_000);
	expect(warm).toHaveBeenCalledOnce();
	await auth.saveApiKey(provider, "replacement");
	await auth.setPromptCache(provider, { retention: "short", warm: true });
	gate.resolve(reply);
	await auth.cache.close();
	expect((await auth.cache.usage()).get(provider)).toMatchObject({ requests: 0, cost: 0 });
});

it("does not reuse the account's cache permission with per-request credentials or headers", async () => {
	const { auth, model } = await warmingFixture();
	const bodies = captureMessages(model.id);
	const overrides = [
		{ apiKey: "override" },
		{ env: { MODE: "dev" } },
		{ headers: { "x-project": "fixture" } },
		{ transformHeaders: () => ({ "x-project": "fixture" }) },
	];
	for (const [index, options] of overrides.entries()) {
		const context = { messages: [{ role: "user" as const, content: "first", timestamp: 2 }] };
		const turn = auth.cache.stream(model, context, { sessionId: String(index), ...options });
		expect((await turn.result()).stopReason).toBe("stop");
		await vi.advanceTimersByTimeAsync(270_000);
		expect(bodies).toHaveLength(index + 1);
	}
});

it("checks permission again after a different process disables warming during authentication", async () => {
	const { auth, db, model } = await warmingFixture();
	const worker = new ProviderCache(db.sqlite, auth.models);
	await worker.load();
	const gate = Promise.withResolvers<void>();
	try {
		const bodies = captureMessages(model.id);
		const context = { messages: [{ role: "user" as const, content: "first", timestamp: 2 }] };
		await worker.stream(model, context, { sessionId: "demo" }).result();
		const refresh = vi.spyOn(auth.models, "completeSimple");
		const getAuth = auth.models.getAuth.bind(auth.models);
		const pending = vi.spyOn(auth.models, "getAuth").mockImplementationOnce(async (...args) => {
			await gate.promise;
			return getAuth(...args);
		});
		await vi.advanceTimersByTimeAsync(270_000);
		expect(pending).toHaveBeenCalledOnce();
		await auth.setPromptCache(provider, { retention: "short", warm: false });
		gate.resolve();
		await refresh.mock.results[0]?.value;
		expect(bodies).toHaveLength(1);
	} finally {
		gate.resolve();
		await worker.close();
	}
});

it("keeps subsequent transcript edits out of the first prompt refresh", async () => {
	const { auth, model } = await warmingFixture();
	const bodies = captureMessages(model.id);
	const context = { messages: [{ role: "user" as const, content: "first", timestamp: 2 }] };
	const turn = auth.cache.stream(model, context, {
		sessionId: "demo",
		onResponse() {
			context.messages.push({ role: "user", content: "next turn", timestamp: 3 });
		},
	});
	expect((await turn.result()).stopReason).toBe("stop");
	expect(context.messages).toHaveLength(2);
	await vi.advanceTimersByTimeAsync(270_000);
	expect(bodies).toHaveLength(2);
	expect(bodies[1]).toContain("first");
	expect(bodies[1]).not.toContain("next turn");
});

it("refreshes during a long subagent reply but stops when the subagent has finished", async () => {
	const { auth, db, model } = await warmingFixture();
	const hold = vi.fn();
	const worker = new ProviderCache(db.sqlite, auth.models, hold, false);
	const started = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	try {
		await worker.load();
		const bodies = captureMessages(model.id);
		const last = fauxAssistantMessage("Working");
		last.usage.input = 900_000;
		const turn = worker.stream(
			model,
			{ messages: [last, { role: "user", content: "finish", timestamp: 3 }] },
			{
				sessionId: "child",
				onResponse: () => {
					started.resolve();
					return release.promise;
				},
			},
		);
		await started.promise;
		await vi.advanceTimersByTimeAsync(270_000);
		expect(bodies).toHaveLength(2);
		release.resolve();
		expect((await turn.result()).stopReason).toBe("stop");
		await vi.advanceTimersByTimeAsync(270_000);
		expect(bodies).toHaveLength(2);
		expect(hold).not.toHaveBeenCalled();
	} finally {
		release.resolve();
		await worker.close();
	}
});
