import { createServer } from "node:http";
import { expect, it, onTestFinished, vi } from "vitest";
import { createTestHost } from "../../../src/extensions/testing.js";

const key = "secret-for-a-local-test";
const small = {
	id: "local-think",
	name: "Desk",
	api: "openai-responses",
	contextWindow: 8192,
	maxTokens: 1024,
	reasoning: false,
	vision: false,
	cost: { input: 2.4, output: 5, cacheRead: 0.1, cacheWrite: 0 },
};
const endpoint = {
	id: "bench",
	name: "Bench",
	baseUrl: "http://127.0.0.1:11434/v1",
	defaultModel: small.id,
	models: [small, "other"],
	apiKey: key,
};
async function host() {
	const fixture = await createTestHost();
	onTestFinished(fixture.dispose);
	const send = (value: object, suffix = "") =>
		fixture.request(`/api/ai/endpoint${suffix}`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(value),
		});
	return { ...fixture.host, send };
}

it("keeps a model's declared limits, rates and wire format when loading saved accounts", async () => {
	const { auth, db, send } = await host();
	const response = await send(endpoint);
	expect(response.status).toBe(200);
	expect(await response.text()).not.toContain(key);
	const model = auth.models.getModel(endpoint.id, small.id);
	expect(model).toMatchObject({
		api: small.api,
		contextWindow: 8192,
		maxTokens: 1024,
		reasoning: false,
		input: ["text"],
		name: "Desk",
		cost: small.cost,
	});
	expect(auth.models.getModel(endpoint.id, "other")).toMatchObject({
		api: "openai-completions",
		contextWindow: 128000,
		maxTokens: 16384,
	});
	await auth.init();
	expect(auth.models.getModel(endpoint.id, small.id)).toEqual(model);
	const view = (await auth.getCatalogue()).connections.find((x) => x.id === endpoint.id);
	expect(view?.models).toContainEqual(
		expect.objectContaining({
			id: small.id,
			contextWindow: 8192,
			reasoning: false,
			vision: false,
			endpoint: { api: small.api, name: small.name, maxTokens: 1024, cost: small.cost },
		}),
	);
	const [record] = await db.customProviders.list();
	expect(record?.apiKeyEnc).toBeTruthy();
	expect(JSON.stringify(record)).not.toContain(key);
});

it("rejects a second editor's stale change, preserves credentials and leaves unrelated models alone", async () => {
	const { auth, db, send } = await host();
	expect((await send({ ...endpoint, models: ["other"] })).status).toBe(200);
	const [before] = await db.customProviders.list();
	if (!before) throw new Error("Expected saved connection");
	const edit = { id: endpoint.id, version: before.updatedAt, model: small };
	const [left, right] = await Promise.all([
		send(edit, "/model"),
		send({ ...edit, model: { ...small, contextWindow: 4096 } }, "/model"),
	]);
	expect([left.status, right.status].sort()).toEqual([200, 409]);
	const contextWindow = left.ok ? 8192 : 4096;
	await auth.init();
	expect(auth.models.getModel(endpoint.id, small.id)?.contextWindow).toBe(contextWindow);
	expect((await auth.models.getAuth(endpoint.id))?.auth.apiKey).toBe(key);
	const [saved] = await db.customProviders.list();
	expect(saved?.apiKeyEnc).toBe(before.apiKeyEnc);
	expect(saved?.updatedAt).not.toBe(before.updatedAt);
	expect(auth.models.getModel(endpoint.id, "other")).toBeDefined();
	const add = { ...edit, version: saved?.updatedAt, model: { ...small, id: "next" } };
	expect((await send(add, "/model")).status).toBe(200);
	expect(auth.models.getModel(endpoint.id, "next")?.contextWindow).toBe(8192);
	expect((await send(edit, "/model")).status).toBe(409);
	await auth.removeConnection(endpoint.id);
	expect((await send(add, "/model")).status).toBe(404);
	expect(auth.models.getProvider(endpoint.id)).toBeUndefined();
});

it("refuses invalid models before changing the saved account", async () => {
	const { auth, send, db } = await host();
	for (const bad of [
		{ api: "missing" },
		{ contextWindow: 0 },
		{ maxTokens: 1.5 },
		{ cost: { ...small.cost, input: -1 } },
		{ id: " " },
		{ vision: "yes" },
	]) {
		const response = await send({ ...endpoint, models: [{ ...small, ...bad }] });
		expect(response.status).toBe(400);
	}
	expect((await send({ ...endpoint, models: [small, small] })).status).toBe(400);
	expect(await db.customProviders.list()).toEqual([]);
	expect(auth.models.getProvider(endpoint.id)).toBeUndefined();
});

it("does not store an endpoint that cannot be reconstructed on restart", async () => {
	const { send, db } = await host();
	const badUrls = [
		"http://user:password@localhost",
		"http://localhost/v1?",
		"http://localhost/v1#",
		"http://localhost/v1?key=hidden",
		"http://localhost/v1#models",
	];
	for (const baseUrl of badUrls) expect((await send({ ...endpoint, baseUrl })).status, baseUrl).toBe(400);
	expect((await send({ ...endpoint, defaultModel: "line\nbreak" })).status).toBe(400);
	expect(await db.customProviders.list()).toEqual([]);
});

it("keeps endpoint edits ordered even when a reconnect and a key rotation share a timestamp", async () => {
	const { send, auth, db } = await host();
	vi.useFakeTimers({ toFake: ["Date"] });
	onTestFinished(() => {
		vi.useRealTimers();
	});
	vi.setSystemTime(new Date("2026-02-05T10:00:00.000Z"));
	await send(endpoint);
	const [row] = await db.customProviders.list();
	if (!row) throw new Error("Expected a saved connection.");
	const edit = { id: endpoint.id, version: row.updatedAt, model: { ...small, maxTokens: 123 } };
	expect((await send({ ...endpoint, apiKey: "replacement" })).status).toBe(200);
	expect((await send(edit, "/model")).status).toBe(409);
	const [newer] = await db.customProviders.list();
	if (!newer) throw new Error("Reconnected endpoint disappeared.");
	expect((await send({ ...edit, version: newer.updatedAt }, "/model")).status).toBe(200);
	expect((await auth.models.getAuth(endpoint.id))?.auth.apiKey).toBe("replacement");
});

it("loads unaffected connections when a saved model list is unreadable", async () => {
	const { send, db } = await host();
	await send(endpoint);
	await send({ ...endpoint, id: "another" });
	await db.sqlite.run("UPDATE tome_app_custom_providers SET models_json=? WHERE id=?", `invalid-${key}`, endpoint.id);
	const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	try {
		expect((await db.customProviders.list()).map(({ id }) => id)).toEqual(["another"]);
		expect(warn).toHaveBeenCalledWith(expect.stringMatching(/unreadable model list/));
		expect(JSON.stringify(warn.mock.calls)).not.toContain(key);
	} finally {
		warn.mockRestore();
	}
});

function streamingReply(api: string) {
	const text = "Welcome";
	const usage = { input_tokens: 12, output_tokens: 3, total_tokens: 15 };
	const reply = { type: "message", role: "assistant", id: "one", content: [{ type: "output_text", text }] };
	const events =
		api === "anthropic-messages"
			? [
					{ type: "message_start", message: { id: "one", model: "local", role: "assistant", usage } },
					{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
					{ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
					{ type: "content_block_stop", index: 0 },
					{ type: "message_delta", delta: { stop_reason: "end_turn" }, usage },
					{ type: "message_stop" },
				]
			: api === "google-generative-ai"
				? [
						{
							candidates: [{ index: 0, finishReason: "STOP", content: { role: "model", parts: [{ text }] } }],
							usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 3, totalTokenCount: 15 },
						},
					]
				: api === "openai-responses"
					? [
							{ type: "response.created", response: { id: "one" } },
							{ type: "response.output_item.added", output_index: 0, item: { ...reply, content: [] } },
							{ type: "response.output_text.delta", output_index: 0, delta: text },
							{ type: "response.output_item.done", output_index: 0, item: reply },
							{ type: "response.completed", response: { id: "one", status: "completed", usage } },
						]
					: [
							{
								choices: [{ index: 0, finish_reason: "stop", delta: { content: text } }],
								usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 },
							},
						];
	return events
		.map(
			(event) =>
				`${api === "anthropic-messages" && "type" in event ? `event: ${event.type}\n` : ""}data: ${JSON.stringify(event)}\n\n`,
		)
		.join("");
}

it.each([
	["openai-completions", "/v1", "authorization", `Bearer ${key}`],
	["openai-responses", "/v1", "authorization", `Bearer ${key}`],
	["anthropic-messages", "", "x-api-key", key],
	["google-generative-ai", "/v1beta", "x-goog-api-key", key],
	["mistral-conversations", "/v1", "authorization", `Bearer ${key}`],
])("discovers model IDs and saves the selected %s protocol", async (api, version, header, expected) => {
	const { auth, send } = await host();
	const calls: unknown[] = [];
	const google = api === "google-generative-ai";
	const requests: unknown[] = [];
	const server = createServer((req, res) => {
		if (req.method === "POST") {
			let body = "";
			req.setEncoding("utf8");
			req.on("data", (chunk) => {
				body += chunk;
			});
			req.on("end", () => {
				const data = JSON.parse(body);
				requests.push([
					req.url,
					req.headers[header],
					data.max_tokens ??
						data.max_completion_tokens ??
						data.max_output_tokens ??
						data.generationConfig?.maxOutputTokens,
				]);
				res.writeHead(200, { "content-type": "text/event-stream" });
				res.end(streamingReply(api));
			});
			return;
		}
		calls.push([req.url, req.headers[header], req.headers["anthropic-version"]]);
		res.end(
			JSON.stringify(
				google
					? { models: [{ name: "models/local" }, { name: "models/local" }, { name: "  " }, null] }
					: { data: [{ id: "local" }] },
			),
		);
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	onTestFinished(() => {
		server.close();
	});
	const address = server.address();
	if (!address || typeof address === "string") throw new Error("Expected a port");
	const input = { baseUrl: `http://127.0.0.1:${address.port}${version}`, api, apiKey: key };
	expect(await (await send(input, "/discover")).json()).toEqual({ models: ["local"] });
	expect((await send({ id: "desk", name: "Desk", ...input, defaultModel: "" })).status).toBe(200);
	expect(calls).toEqual(
		Array(2).fill([
			google ? "/v1beta/models" : "/v1/models",
			expected,
			api === "anthropic-messages" ? "2023-06-01" : undefined,
		]),
	);
	await auth.init();
	const model = auth.models.getModel("desk", "local");
	if (!model) throw new Error("Model missing after reload");
	expect(model.api).toBe(api);
	const result = await auth.models.completeSimple(
		model,
		{ messages: [{ role: "user", content: "Hello", timestamp: 1 }] },
		{ signal: AbortSignal.timeout(3000) },
	);
	const target = google
		? "/v1beta/models/local:streamGenerateContent?alt=sse"
		: api === "anthropic-messages"
			? "/v1/messages"
			: api === "openai-responses"
				? "/v1/responses"
				: "/v1/chat/completions";
	expect(requests).toEqual([[target, expected, 16384]]);
	expect(result.errorMessage).toBeUndefined();
	expect(result.content).toContainEqual(expect.objectContaining({ type: "text", text: "Welcome" }));
	expect(result.usage.output).toBe(3);
});
