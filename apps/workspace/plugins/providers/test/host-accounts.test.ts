import { createServer } from "node:http";
import { fauxProvider } from "@tome/ai";
import { builtinProviders } from "@tome/ai/providers/all";
import { it, expect, vi } from "vitest";
import { createTestHost } from "../../../src/extensions/testing.js";
import { PROVIDER_CATALOG } from "../provider-catalog.js";

it("offers only bundled chat models as preferences for built-in accounts", () => {
	const providers = builtinProviders();
	const missing = PROVIDER_CATALOG.filter((entry) => {
		if (entry.supportsEndpoint || !entry.defaultModel) return false;
		const provider = providers.find((item) => item.id === entry.id);
		return !provider?.getModels().some((model) => model.id === entry.defaultModel);
	});
	expect(missing.map(({ id, defaultModel }) => [id, defaultModel])).toEqual([]);
});

it("distinguishes duplicate model names within one provider and keeps the selected ID", async () => {
	const app = await createTestHost();
	const { auth } = app.host;
	try {
		const models = [
			{ id: "openai/gpt-5.2", name: "GPT 5.2" },
			{ id: "openai/gpt-5.2-pro", name: "GPT 5.2 ", label: "Preview" },
			{ id: "fast", name: "  Fast   replies " },
			{ id: "local", name: " " },
			{ id: "local:v2", name: "local" },
			{ id: "archive", name: "local:v2" },
		];
		auth.models.setProvider(fauxProvider({ provider: "gateway", models }).provider);
		auth.models.setProvider(fauxProvider({ provider: "other", models: models.slice(0, 1) }).provider);
		const { connections } = await auth.setDefaultProvider("gateway", "openai/gpt-5.2-pro");
		expect(connections.find((c) => c.id === "gateway")?.models).toMatchObject([
			{ id: "openai/gpt-5.2", label: "openai/gpt-5.2", note: "GPT 5.2" },
			{ id: "openai/gpt-5.2-pro", label: "openai/gpt-5.2-pro", note: "GPT 5.2 · Preview" },
			{ id: "fast", label: "Fast replies" },
			{ id: "local", label: "local" },
			{ id: "local:v2", label: "local:v2", note: "local" },
			{ id: "archive", label: "archive", note: "local:v2" },
		]);
		expect(connections.find((c) => c.id === "other")?.models[0]?.label).toBe("GPT 5.2");
		expect(await auth.resolveModelRef()).toMatchObject({ provider: "gateway", modelId: "openai/gpt-5.2-pro" });
	} finally {
		await app.dispose();
	}
});

it("looks up local endpoint models, including a key only in the discovery request", async () => {
	const app = await createTestHost();
	const received = vi.fn();
	const model = createServer((req, res) => {
		received(req.method, req.url, req.headers.authorization);
		res.end(JSON.stringify({ data: [{ id: "local-1" }, { id: " " }, { id: " local-1 " }] }));
	});
	try {
		await new Promise<void>((resolve) => model.listen(0, "127.0.0.1", resolve));
		const server = model.address();
		if (!server || typeof server === "string") throw new Error("No test server port");
		const response = await app.request("/api/ai/endpoint/discover", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ baseUrl: `http://127.0.0.1:${server.port}/v1/`, apiKey: "local-only" }),
		});
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ models: ["local-1"] });
		expect(received).toHaveBeenCalledWith("GET", "/v1/models", "Bearer local-only");
		expect(await app.host.db.customProviders.list()).toEqual([]);
	} finally {
		model.close();
		await app.dispose();
	}
});

it("relays a cancelled and a completed account connection and drops providers removed on reload", async () => {
	const app = await createTestHost();
	const auth = app.host.auth;
	const provider = "workspace-test";
	const faux = fauxProvider({ provider, models: [{ id: "example", name: "Example" }] });
	const value = {
		type: "oauth" as const,
		access: "fixture-token",
		refresh: "fixture-refresh",
		expires: Date.now() + 3600000,
	};
	auth.models.setProvider({
		...faux.provider,
		auth: {
			...faux.provider.auth,
			oauth: {
				name: "Local provider",
				async login(interaction) {
					const code = await interaction.prompt({ type: "manual_code", message: "Test code" });
					if (code !== "local-code") throw new Error("Wrong test value");
					return value;
				},
				async refresh() {
					return value;
				},
				async toAuth(credential) {
					return { apiKey: credential.access };
				},
			},
		},
	});
	const post = (suffix: string, body: object) =>
		app.request(`/api/ai/oauth/${suffix}`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(body),
		});
	const start = async () => {
		const response = await post("start", { provider });
		expect(response.status).toBe(200);
		const { id } = await response.json();
		if (typeof id !== "string") throw new Error("Missing account flow ID");
		await expect.poll(() => auth.getOAuthSession(id)?.status).toBe("waiting_code");
		return id;
	};
	try {
		const first = await start();
		expect((await post(`${first}/cancel`, {})).status).toBe(200);
		expect(auth.getOAuthSession(first)?.status).toBe("cancelled");
		const second = await start();
		expect(
			(await post(`${second}/submit`, { code: "local-code", promptId: auth.getOAuthSession(second)?.promptId }))
				.status,
		).toBe(200);
		await expect.poll(() => auth.getOAuthSession(second)?.status).toBe("completed");
		const response = await app.request(`/api/ai/oauth/${second}`);
		expect(response.status).toBe(200);
		expect(await response.text()).not.toMatch(/fixture-token|fixture-refresh|local-code/);
		expect((await auth.getCatalogue()).connections.find((item) => item.id === provider)).toMatchObject({
			ready: true,
		});
		const pending = await start();
		await auth.saveApiKey(provider, "saved-manually");
		expect(auth.getOAuthSession(pending)?.status).toBe("cancelled");
		expect(() => auth.submitOAuthCode(pending, "local-code", null)).toThrow();
		expect((await auth.getCatalogue()).connections.find((item) => item.id === provider)?.login).toBe("api-key");
		await auth.init();
		expect(auth.models.getProvider(provider)).toBeUndefined();
	} finally {
		await app.dispose();
	}
});

it("releases failed model listings and never attempts discovery with a credential-bearing address", async () => {
	const app = await createTestHost();
	const unavailable = new Response("Try later", { status: 503 });
	const remote = vi.spyOn(globalThis, "fetch").mockResolvedValue(unavailable);
	try {
		await expect(app.host.auth.discoverEndpointModels("https://models.example.test")).resolves.toEqual([]);
		expect(unavailable.bodyUsed).toBe(true);
		await expect(app.host.auth.discoverEndpointModels("https://user:key@models.example.test")).resolves.toEqual([]);
		expect(remote).toHaveBeenCalledTimes(1);
	} finally {
		remote.mockRestore();
		await app.dispose();
	}
});

it("keeps custom endpoint credentials out of the account key route", async () => {
	const app = await createTestHost();
	try {
		const provider = "lab";
		const endpoint = {
			id: provider,
			name: "Lab",
			models: ["local"],
			defaultModel: "local",
			baseUrl: "http://127.0.0.1:9999/v1",
		};
		const send = (route: string, input: object) =>
			app.request(`/api/ai/${route}`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(input),
			});
		expect((await send("endpoint", { ...endpoint, apiKey: "initial" })).status).toBe(200);
		const response = await send("api-key", { provider, apiKey: "account-only" });
		expect(response.status).toBe(400);
		expect(await response.json()).toMatchObject({ error: expect.stringMatching(/endpoint/i) });
		const key = async () => (await app.host.auth.models.getAuth(provider))?.auth.apiKey;
		expect(await key()).toBe("initial");
		expect((await send("endpoint", { ...endpoint, apiKey: "rotated" })).status).toBe(200);
		expect(await key()).toBe("rotated");
	} finally {
		await app.dispose();
	}
});

it("keeps the built-in provider when an older endpoint ID becomes reserved", async () => {
	const app = await createTestHost();
	try {
		const { auth, db } = app.host;
		const original = auth.models.getProvider("openai");
		expect(original).toBeDefined();
		const endpoint = {
			id: "openai",
			name: "Old endpoint",
			baseUrl: "http://127.0.0.1:9999/v1",
			models: ["obsolete"],
			defaultModel: "obsolete",
		};
		await db.customProviders.upsert({ ...endpoint, apiKeyEnc: null });
		await auth.init();
		expect(auth.models.getProvider("openai")).toBe(original);
		const catalogue = await auth.saveApiKey("openai", "test-only");
		const connection = catalogue.connections.find((item) => item.id === "openai");
		expect(connection?.login).toBe("api-key");
		expect(connection?.models.some((m) => m.id === "obsolete")).toBe(false);
		await expect(auth.saveCustomEndpoint(endpoint)).rejects.toThrow(/reserved/);
		await auth.removeConnection("openai");
		expect(auth.models.getProvider("openai")).toBe(original);
	} finally {
		await app.dispose();
	}
});

it("connects a classifier without replacing chat or presenting it as a conversation model", async () => {
	const app = await createTestHost();
	const { auth } = app.host;
	try {
		const first = await auth.saveApiKey("typesafe", "fixture-one");
		const service = first.connections.find((c) => c.provider === "typesafe");
		expect(service).toMatchObject({
			ready: true,
			isDefault: false,
			defaultModel: null,
			models: [],
			specialists: { image: 0, classifier: 1 },
		});
		expect(first.defaultProvider).toBeNull();
		expect(first.needsSetup).toBe(true);
		await expect(auth.setDefaultProvider("typesafe")).rejects.toThrow(/chat/);
		const next = await auth.saveApiKey("openrouter", "fixture-two");
		expect(next.defaultProvider).toBe("openrouter");
		expect(next.needsSetup).toBe(false);
		const connected = next.connections.find((c) => c.provider === "openrouter");
		expect(connected?.specialists?.classifier).toBeGreaterThan(0);
		expect(connected?.specialists?.image).toBeGreaterThan(0);
		expect(connected?.models.map((m) => m.id)).toEqual(
			expect.arrayContaining(auth.models.getModels("openrouter").map((m) => m.id)),
		);
		expect(JSON.stringify(next)).not.toMatch(/fixture-one|fixture-two/);
	} finally {
		await app.dispose();
	}
});

it("keeps other accounts reachable when one saved sign-in cannot be read", async () => {
	const app = await createTestHost();
	const { auth, db } = app.host;
	try {
		await auth.saveApiKey("openai", "offline-key");
		await auth.saveApiKey("anthropic", "offline-key");
		await db.sqlite.run(
			"UPDATE tome_app_credentials SET credential_type='oauth', payload_enc='unreadable-value' WHERE provider_id='anthropic'",
		);
		const response = await app.request("/api/models/catalogue");
		expect(response.status).toBe(200);
		const result = await response.json();
		expect(JSON.stringify(result)).not.toMatch(/offline-key|unreadable-value/);
		expect(result).toMatchObject({
			defaultProvider: "openai",
			needsSetup: false,
			connections: expect.arrayContaining([
				expect.objectContaining({ id: "openai", ready: true }),
				expect.objectContaining({
					id: "anthropic",
					ready: false,
					models: [],
					error: expect.stringMatching(/reconnect/i),
				}),
			]),
		});
		await auth.removeConnection("anthropic");
		expect(
			(await auth.saveApiKey("anthropic", "replacement")).connections.find((entry) => entry.id === "anthropic"),
		).toMatchObject({ ready: true });
	} finally {
		await app.dispose();
	}
});

it("starts independent sign-in renewals together while preserving the model list order", async () => {
	const app = await createTestHost();
	const { auth } = app.host;
	const ids = ["offline-first", "offline-second"];
	const release = Promise.withResolvers<void>();
	const entered = Promise.withResolvers<void>();
	const starts: string[] = [];
	try {
		for (const id of ids) {
			const { provider } = fauxProvider({ provider: id, models: [{ id: "local", name: "Local" }] });
			const stored = { type: "oauth", access: "expired", refresh: "fixture", expires: 0 } as const;
			auth.models.setProvider({
				...provider,
				auth: {
					oauth: {
						name: id,
						login: async () => stored,
						toAuth: async (credential) => ({ apiKey: credential.access }),
						async refresh() {
							starts.push(id);
							entered.resolve();
							if (id === ids[0]) await release.promise;
							return { ...stored, access: "renewed", expires: Date.now() + 3600000 };
						},
					},
				},
			});
			await auth.models.login(id, "oauth", { prompt: async () => "", notify() {} });
		}
		const pending = auth.getCatalogue();
		await entered.promise;
		await new Promise<void>((resolve) => setImmediate(resolve));
		const concurrent = starts.slice();
		release.resolve();
		const catalogue = await pending;
		expect(concurrent.sort()).toEqual(ids);
		expect(
			catalogue.connections.filter((item) => ids.includes(item.id)).map(({ id, ready }) => ({ id, ready })),
		).toEqual(ids.map((id) => ({ id, ready: true })));
	} finally {
		release.resolve();
		await app.dispose();
	}
});
