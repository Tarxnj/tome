import { decodeApproval, decodeSubagent, decodeChannel } from "../../src/storage/database-records.js";
import { expectPresent } from "../../../../test/expect-present.ts";
import { sessionCredentials } from "../../src/workers/session-services.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxProvider, type OAuthCredential } from "@tome/ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PROVIDER_CATALOG } from "../../plugins/providers/provider-catalog.js";
import { AuthManager } from "../../plugins/providers/server/auth-manager.js";
import { SqliteCredentialStore } from "../../src/storage/credential-store.js";
import { TomeDb } from "../../src/storage/database.js";
import { SecretBox } from "../../src/security.js";

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
	for (const fn of cleanups.splice(0).reverse()) {
		await fn().catch(() => {});
	}
});

describe("SqliteCredentialStore & AuthManager", () => {
	it("serializes concurrent credential modifications and encrypts payloads at rest", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-auth-"));
		const db = await TomeDb.open(dir);
		cleanups.push(async () => {
			await db.close();
			rmSync(dir, { recursive: true, force: true });
		});

		const secrets = new SecretBox(dir);
		const store = new SqliteCredentialStore(db.sqlite, secrets);

		const order: number[] = [];
		await Promise.all([
			store.modify("anthropic", async () => {
				await new Promise((r) => setTimeout(r, 30));
				order.push(1);
				return { type: "api_key", key: "sk-first" };
			}),
			store.modify("anthropic", async (prev) => {
				order.push(2);
				expect(prev?.type).toBe("api_key");
				return { type: "api_key", key: "sk-second" };
			}),
		]);

		expect(order).toEqual([1, 2]);
		const finalCred = await store.read("anthropic");
		expect(finalCred).toEqual({ type: "api_key", key: "sk-second" });

		const rawRow = await db.sqlite.get<{ payload_enc: string }>(
			"SELECT payload_enc FROM tome_app_credentials WHERE provider_id = 'anthropic'",
		);
		expect(rawRow?.payload_enc).toBeTruthy();
		expect(rawRow?.payload_enc).not.toContain("sk-second");
	});

	it("keeps tool names consistent with agent permissions", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-tools-"));
		const db = await TomeDb.open(dir);
		const secrets = new SecretBox(dir);
		const credentials = new SqliteCredentialStore(db.sqlite, secrets);
		const auth = new AuthManager({ db, credentials, secrets });
		cleanups.push(async () => {
			auth.close();
			await db.close();
			rmSync(dir, { recursive: true, force: true });
		});
		const model = expectPresent(auth.models.getModels("anthropic")[0]);
		const requests: unknown[] = [];
		await auth.models
			.streamSimple(
				model,
				{
					tools: [{ name: "read", description: "Read a file", parameters: { type: "object", properties: {} } }],
					messages: [{ role: "user", content: "Read a file", timestamp: 1 }],
				},
				{
					apiKey: "sk-ant-oat01-local-fixture",
					fetch: async (_url, init) => {
						requests.push(JSON.parse(String(init?.body)));
						return new Response("Fixture", { status: 400 });
					},
				},
			)
			.result();
		expect(requests).toHaveLength(1);
		expect(requests[0]).toMatchObject({ tools: expect.arrayContaining([expect.objectContaining({ name: "read" })]) });
	});

	it("offers working authentication methods and lists both OpenCode catalogs with independently saved keys", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-providers-"));
		const db = await TomeDb.open(dir);
		cleanups.push(async () => {
			await db.close();
			rmSync(dir, { recursive: true, force: true });
		});
		const secrets = new SecretBox(dir);
		const credentials = new SqliteCredentialStore(db.sqlite, secrets);
		const auth = new AuthManager({ db, credentials, secrets });
		await auth.init();
		for (const item of PROVIDER_CATALOG) {
			const methods = auth.models.getProvider(item.id)?.auth;
			if (item.supportsOAuth) expect(methods?.oauth, item.id).toBeDefined();
			if (item.supportsApiKey) expect(methods?.apiKey, item.id).toBeDefined();
		}
		for (const id of ["opencode", "opencode-go"]) {
			expect(PROVIDER_CATALOG.find((item) => item.id === id)).toMatchObject({
				supportsApiKey: true,
				supportsOAuth: false,
			});
			const catalogue = await auth.saveApiKey(id, `fixture-key-${id}`);
			const connection = catalogue.connections.find((item) => item.id === id);
			expect(connection).toMatchObject({ login: "api-key", ready: true });
			expect(connection?.models.some((model) => model.id === connection.defaultModel)).toBe(true);
			expect(JSON.stringify(catalogue)).not.toContain("fixture-key");
		}
	});

	it("drops a stale endpoint when a replacement credential cannot be opened", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-refresh-"));
		const db = await TomeDb.open(dir);
		const secrets = new SecretBox(dir);
		const auth = new AuthManager({
			db,
			secrets,
			credentials: new SqliteCredentialStore(db.sqlite, secrets),
		});
		cleanups.push(async () => {
			auth.close();
			await db.close();
			rmSync(dir, { recursive: true, force: true });
		});
		const endpoint = {
			id: "custom-local",
			name: "Local",
			baseUrl: "http://127.0.0.1:11434/v1",
			defaultModel: "test",
			apiKey: "fixture-key",
		};
		await auth.saveCustomEndpoint(endpoint);
		expect(auth.models.getProvider(endpoint.id)).toBeDefined();
		await db.sqlite.run(
			"UPDATE tome_app_custom_providers SET api_key_enc='broken-credential' WHERE id=?",
			endpoint.id,
		);
		const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
		try {
			await auth.init();
			expect(auth.models.getProvider(endpoint.id)).toBeUndefined();
			expect(warn).toHaveBeenCalledWith(expect.stringContaining(endpoint.id));
			expect(JSON.stringify(warn.mock.calls)).not.toMatch(/fixture-key|broken-credential/);
		} finally {
			warn.mockRestore();
		}
		await auth.saveCustomEndpoint(endpoint);
		expect(auth.models.getProvider(endpoint.id)).toBeDefined();
	});
	it("registers API key and custom OpenAI-compatible endpoints and persists across reload", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-cat-"));
		const db = await TomeDb.open(dir);
		const secrets = new SecretBox(dir);
		const creds = new SqliteCredentialStore(db.sqlite, secrets);
		const auth = new AuthManager({ db, credentials: creds, secrets });
		await auth.init();

		const cat1 = await auth.saveApiKey("anthropic", "sk-ant-test-key-001");
		expect(cat1.connections.some((c) => c.id === "anthropic" && c.login === "api-key")).toBe(true);
		expect(cat1.defaultProvider).toBe("anthropic");

		const cat2 = await auth.saveCustomEndpoint({
			id: "ollama",
			name: "Ollama",
			baseUrl: "http://127.0.0.1:11434/v1",
			defaultModel: "qwen2.5-coder:14b",
			models: ["qwen2.5-coder:14b", "llama3.2"],
		});
		const ollama = cat2.connections.find((c) => c.id === "ollama");
		expect(ollama?.login).toBe("endpoint");
		expect(ollama?.models.map((m) => m.id)).toEqual(["qwen2.5-coder:14b", "llama3.2"]);

		const auth2 = new AuthManager({ db, credentials: creds, secrets });
		await auth2.init();
		const reloaded = await auth2.getCatalogue();
		expect(reloaded.connections.some((c) => c.id === "ollama")).toBe(true);
		expect(reloaded.connections.some((c) => c.id === "anthropic")).toBe(true);

		await expect(
			auth2.saveCustomEndpoint({
				id: "openai",
				name: "Spoof",
				defaultModel: "test",
				baseUrl: "http://127.0.0.1:11434/v1",
			}),
		).rejects.toThrow(/reserved/i);

		const afterRemove = await auth2.removeConnection("ollama");
		expect(afterRemove.connections.some((c) => c.id === "ollama")).toBe(false);

		auth.close();
		auth2.close();
		await db.close();
		rmSync(dir, { recursive: true, force: true });
	});
	it("offers only models this account can use and never substitutes a different explicit choice", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-eligible-"));
		const db = await TomeDb.open(dir);
		const secrets = new SecretBox(dir);
		const credentials = new SqliteCredentialStore(db.sqlite, secrets);
		const auth = new AuthManager({ db, credentials, secrets });
		cleanups.push(async () => {
			auth.close();
			await db.close();
			rmSync(dir, { recursive: true, force: true });
		});
		const provider = "github-copilot";
		const models = auth.models.getModels(provider);
		const unavailable = expectPresent(models[0]).id;
		const modelId = expectPresent(models[1]).id;
		const connect = (availableModelIds: string[]) =>
			credentials.modify(provider, async () => ({
				type: "oauth",
				access: "fixture",
				refresh: "fixture",
				expires: Date.now() + 3600000,
				availableModelIds,
			}));
		await connect([modelId]);
		await db.updateSettings({ defaultProvider: provider, defaultModel: unavailable });
		const catalogue = await auth.getCatalogue();
		expect(catalogue.connections.find((c) => c.id === provider)).toMatchObject({
			ready: true,
			models: [{ id: modelId }],
			defaultModel: modelId,
		});
		expect(await auth.resolveModelRef()).toMatchObject({ provider, modelId });
		expect(await auth.resolveModelRef({ provider, modelId: unavailable })).toBeNull();
		await expect(auth.setDefaultProvider(provider, unavailable)).rejects.toThrow(/choose another model/i);
		await auth.setDefaultProvider(provider, modelId);
		await connect([]);
		expect((await auth.getCatalogue()).connections.find((c) => c.id === provider)).toMatchObject({
			ready: false,
			models: [],
			defaultModel: null,
			error: expect.stringMatching(/no chat models/i),
		});
		expect(await auth.resolveModelRef()).toBeNull();
		await expect(auth.setDefaultProvider(provider)).rejects.toThrow(/no chat models/i);
	});
	it("renews an expired account once for concurrent readers and shows a reconnect action on revocation", async () => {
		const dir = mkdtempSync(join(tmpdir(), "tome-renew-"));
		const db = await TomeDb.open(dir);
		const secrets = new SecretBox(dir);
		const credentials = new SqliteCredentialStore(db.sqlite, secrets);
		const auth = new AuthManager({ db, credentials, secrets });
		cleanups.push(async () => {
			auth.close();
			await db.close();
			rmSync(dir, { recursive: true, force: true });
		});
		const faux = fauxProvider({ provider: "work-account", models: [{ id: "local-test", name: "Work" }] });
		const expired: OAuthCredential = {
			type: "oauth",
			access: "expired-access",
			refresh: "old-refresh",
			expires: Date.now() - 1000,
		};
		const fresh: OAuthCredential = {
			type: "oauth",
			access: "new-access",
			refresh: "rotated-refresh",
			expires: Date.now() + 3_600_000,
		};
		const refresh = vi.fn(async () => {
			await new Promise((resolve) => setTimeout(resolve, 20));
			return fresh;
		});
		auth.models.setProvider({
			...faux.provider,
			auth: {
				oauth: {
					name: "Work",
					login: async () => expired,
					refresh,
					toAuth: async (credential) => ({ apiKey: credential.access }),
				},
			},
		});
		await expect(auth.saveApiKey("work-account", "dummy")).rejects.toThrow(/OAuth sign-in/);
		await credentials.modify("work-account", async () => expired);
		const local = fauxProvider({ provider: "studio", models: [{ id: "local", name: "Offline" }] });
		auth.models.setProvider(local.provider);
		const explicit = { provider: "studio", modelId: "local" };
		expect(await auth.resolveModelRef(explicit)).toMatchObject(explicit);
		expect(await auth.resolveModelRef({ provider: "unknown-account" })).toBeNull();
		expect(refresh).not.toHaveBeenCalled();
		await db.updateSettings({ defaultProvider: explicit.provider, defaultModel: explicit.modelId });
		expect(await auth.resolveModelRef()).toMatchObject(explicit);
		expect(refresh).not.toHaveBeenCalled();
		const session = sessionCredentials(new SqliteCredentialStore(db.sqlite, secrets), async (provider, signal) => {
			await auth.models.getAuth(provider, signal ? { signal } : {});
		});
		const [rotated, ...catalogues] = await Promise.all([
			session.read("work-account"),
			auth.getCatalogue(),
			auth.getCatalogue(),
		]);
		expect(rotated).toEqual(fresh);
		await expect(session.delete("work-account")).rejects.toThrow(/host/);
		await expect(session.modify("work-account", async () => expired)).rejects.toThrow(/host/);
		expect(refresh).toHaveBeenCalledTimes(1);
		for (const cat of catalogues) {
			expect(cat.connections.find((c) => c.id === "work-account")).toMatchObject({ ready: true, login: "oauth" });
			expect(JSON.stringify(cat)).not.toContain(fresh.access);
		}
		expect(await new SqliteCredentialStore(db.sqlite, secrets).read("work-account")).toEqual(fresh);
		expect(await auth.resolveModelRef({ provider: "unknown-account" })).toBeNull();
		await credentials.modify("work-account", async () => expired);
		refresh.mockImplementation(async () => {
			await new Promise((resolve) => setTimeout(resolve, 20));
			throw new Error("revoked");
		});
		const failed = await Promise.all([auth.getCatalogue(), auth.getCatalogue()]);
		expect(refresh).toHaveBeenCalledTimes(2);
		expect(failed[0].connections.find((c) => c.id === "work-account")).toMatchObject({
			ready: false,
			error: expect.stringMatching(/reconnect/i),
		});
		refresh.mockResolvedValue(fresh);
		expect((await auth.getCatalogue()).connections.find((c) => c.id === "work-account")?.ready).toBe(true);
		const previous = credentials.read.bind(credentials);
		const read = vi
			.spyOn(credentials, "read")
			.mockImplementation(async (provider, options) =>
				provider === "work-account" ? undefined : previous(provider, options),
			);
		try {
			expect((await auth.getCatalogue()).connections.find((c) => c.id === "work-account")).toMatchObject({
				ready: false,
				error: expect.stringMatching(/Reconnect/),
			});
		} finally {
			read.mockRestore();
		}
	});
});

it("keeps valid endpoint models when individual entries are malformed and clears a removed default", async () => {
	const dir = mkdtempSync(join(tmpdir(), "tome-endpoint-"));
	const db = await TomeDb.open(dir);
	const secrets = new SecretBox(dir);
	const auth = new AuthManager({
		db,
		credentials: new SqliteCredentialStore(db.sqlite, secrets),
		secrets,
	});
	const fetchModels = vi
		.spyOn(globalThis, "fetch")
		.mockImplementation(async () =>
			Response.json({ data: [null, { id: " one " }, { id: 2 }, {}, { id: "  " }, { id: "two" }] }),
		);
	try {
		const endpoint = { id: "local-test", name: "Test", baseUrl: "https://models.example.test/v1/", defaultModel: "" };
		for (const baseUrl of ["file:///fixture", "invalid"])
			await expect(auth.saveCustomEndpoint({ ...endpoint, baseUrl })).rejects.toThrow(/Base URL/);
		expect(fetchModels).not.toHaveBeenCalled();
		fetchModels.mockResolvedValueOnce(Response.json({ data: {} }));
		await expect(auth.saveCustomEndpoint(endpoint)).rejects.toThrow(/Specify a model/);
		const added = await auth.saveCustomEndpoint(endpoint);
		const models = added.connections.find((c) => c.id === endpoint.id)?.models;
		expect(models?.map((m) => m.id)).toEqual(["one", "two"]);
		await expect(auth.setDefaultProvider("missing")).rejects.toThrow(/not connected/);
		await auth.setDefaultProvider(endpoint.id, "two");
		expect(await db.getSettings()).toMatchObject({ defaultProvider: endpoint.id, defaultModel: "two" });
		const updated = await auth.saveCustomEndpoint({ ...endpoint, defaultModel: "three", models: ["three"] });
		expect(updated.defaultModel).toBe("three");
		expect(await auth.resolveModelRef()).toMatchObject({ provider: endpoint.id, modelId: "three" });
		await db.updateSettings({ defaultModel: null });
		expect((await auth.getCatalogue()).defaultModel).toBe("three");
		await auth.removeConnection(endpoint.id);
		expect(await db.getSettings()).toMatchObject({ defaultProvider: null, defaultModel: null });
	} finally {
		fetchModels.mockRestore();
		auth.close();
		await db.close();
		rmSync(dir, { recursive: true, force: true });
	}
});

it("keeps damaged agent restrictions from turning a private skill into a shared one", async () => {
	const dir = mkdtempSync(join(tmpdir(), "tome-scope-"));
	const db = await TomeDb.open(dir);
	try {
		const skill = await db.skills.upsert({
			slug: "private",
			title: "Private",
			instructions: "Only this project",
			summary: "",
			agentIds: ["owner"],
		});
		expect(skill.agentIds).toEqual(["owner"]);
		for (const stored of ["[42]", '[1,"owner"]', "{}", "bad"]) {
			await db.sqlite.run("UPDATE tome_app_skills SET agent_ids_json=? WHERE slug=?", stored, skill.slug);
			await expect(db.skills.get(skill.slug)).rejects.toThrow(/invalid list/i);
		}
		await db.sqlite.run("UPDATE tome_app_skills SET agent_ids_json='[]' WHERE slug=?", skill.slug);
		expect((await db.skills.get(skill.slug))?.agentIds).toEqual([]);
	} finally {
		await db.close();
		rmSync(dir, { recursive: true, force: true });
	}
});

it("validates approval arguments, policy and subagent status before display", () => {
	expect(() => decodeApproval({ args_json: "[]", status: "pending" })).toThrow();
	expect(() => decodeApproval({ args_json: "{}", status: "missing" })).toThrow();
	expect(() => decodeSubagent({ status: "unknown", kind: "delegation" })).toThrow();
	expect(() => decodeSubagent({ status: "running", kind: "unknown" })).toThrow();
	expect(() => decodeChannel({ started_by: "user", approval_mode: "unknown" }, new Set(), new Set())).toThrow();
	expect(() => decodeChannel({ started_by: "system", approval_mode: null }, new Set(), new Set())).toThrow();
});

it("rejects damaged credentials and unknown kinds without reporting credential contents", async () => {
	const dir = mkdtempSync(join(tmpdir(), "tome-credential-"));
	const db = await TomeDb.open(dir);
	try {
		const secrets = new SecretBox(dir);
		const store = new SqliteCredentialStore(db.sqlite, secrets);
		const account = "sample";
		const valid = { type: "oauth", access: "before", refresh: "refresh", expires: 50, accountId: "one" } as const;
		await store.modify(account, async () => valid);
		expect(await store.read(account)).toEqual(valid);
		for (const damaged of [
			{ ...valid, expires: "later" },
			{ type: "api_key", key: "wrong-kind" },
			{ type: "other", key: "hidden" },
			{ type: "api_key", key: 6 },
			{ type: "api_key", env: { X: false } },
		]) {
			await db.sqlite.run(
				"UPDATE tome_app_credentials SET payload_enc=? WHERE provider_id=?",
				secrets.encrypt(JSON.stringify(damaged)),
				account,
			);
			await expect(store.read(account)).rejects.toThrow(
				new Error(
					"Cannot read the saved credential. Check the keychain or restore the original master.key. If the credential is damaged, remove it before reconnecting.",
				),
			);
		}
		await db.sqlite.run("UPDATE tome_app_credentials SET credential_type='missing' WHERE provider_id=?", account);
		await expect(store.list()).rejects.toThrow(/credential/i);
		await store.delete(account);
		expect(await store.list()).toEqual([]);
	} finally {
		await db.close();
		rmSync(dir, { recursive: true, force: true });
	}
});
it("returns the stored creation date after updating a custom endpoint", async () => {
	const dir = mkdtempSync(join(tmpdir(), "tome-provider-"));
	const db = await TomeDb.open(dir);
	try {
		const input = {
			id: "local",
			name: "Local",
			baseUrl: "http://localhost:10000",
			apiKeyEnc: null,
			defaultModel: "sample",
			models: ["sample"],
		};
		await db.customProviders.upsert(input);
		const stamp = "2026-01-01T00:00:00.000Z";
		await db.sqlite.run("UPDATE tome_app_custom_providers SET created_at=? WHERE id=?", stamp, input.id);
		const changed = await db.customProviders.upsert({ ...input, name: "Renamed" });
		expect(changed.createdAt).toBe(stamp);
		expect(await db.customProviders.list()).toEqual([changed]);
	} finally {
		await db.close();
		rmSync(dir, { recursive: true, force: true });
	}
});
