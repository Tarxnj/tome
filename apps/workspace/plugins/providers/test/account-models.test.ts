import { expect, it, vi } from "vitest";
import { createTestHost } from "../../../src/extensions/testing.js";
import { AuthManager } from "../server/auth-manager.js";
import { SqliteCredentialStore } from "../../../src/storage/credential-store.js";
import { SecretBox } from "../../../src/security.js";
import { initializeWorkspaceSchema } from "../../../src/storage/workspace-schema.js";

const provider = "openrouter";
const endpoint = "/api/ai/connections/openrouter/models";

async function account() {
	const app = await createTestHost();
	const auth = app.host.auth;
	const [first, second] = auth.models.getModels(provider);
	if (!first || !second) throw new Error("Expected two bundled chat models");
	const original = globalThis.fetch;
	const lookup = vi.fn(async () =>
		Response.json({ data: [{ id: first.id, context_length: 7319, pricing: { prompt: "0.000004" } }] }),
	);
	const keys: string[] = [];
	const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		if (String(input) !== "https://openrouter.ai/api/v1/models/user") return original(input, init);
		keys.push(new Headers(init?.headers).get("Authorization") ?? "");
		return lookup();
	});
	return {
		app,
		auth,
		first,
		second,
		lookup,
		keys,
		check: () => app.request(endpoint, { method: "POST" }),
		reset: () => app.request(endpoint, { method: "DELETE" }),
		async close() {
			spy.mockRestore();
			await app.dispose();
		},
	};
}

it("checks a saved account only on request, keeps other model kinds and restores the same limits in a fresh worker", async () => {
	const { auth, app, first, second, keys, check, reset, close } = await account();
	try {
		expect((await check()).status).toBe(409);
		await auth.saveApiKey(provider, "local-a");
		await auth.getCatalogue();
		expect(keys).toEqual([]);
		const images = auth.models.getModelsOfType("image", provider);
		const reply = await check();
		expect(reply.status).toBe(200);
		expect(JSON.stringify(await reply.json())).not.toContain("local-a");
		expect(keys).toEqual(["Bearer local-a"]);
		const personal = (await auth.getCatalogue()).connections.find((entry) => entry.id === provider);
		expect(personal?.models.map((model) => model.id)).toEqual([first.id]);
		expect(personal).toMatchObject({ accountModels: true });
		expect(auth.models.getModelsOfType("image", provider)).toEqual(images);
		expect(auth.models.getModel(provider, first.id)).toMatchObject({ contextWindow: 7319, cost: { input: 4 } });
		expect(await auth.resolveModelRef({ provider, modelId: second.id })).toBeNull();

		const db = app.host.db;
		const secrets = new SecretBox(db.dataDir);
		const worker = new AuthManager({ db, secrets, credentials: new SqliteCredentialStore(db.sqlite, secrets) });
		try {
			await worker.init();
			expect(worker.models.getModels(provider)).toEqual(auth.models.getModels(provider));
			expect((await reset()).status).toBe(200);
			await worker.init();
			expect(worker.models.getModels(provider)).toContainEqual(second);
			expect(auth.models.getModel(provider, first.id)).toEqual(first);
			expect(keys).toHaveLength(1);
		} finally {
			worker.close();
		}
	} finally {
		await close();
	}
});

it("keeps a usable list through errors and forgets it on key changes or disconnect", async () => {
	const { auth, first, second, check, lookup, close } = await account();
	try {
		await auth.saveApiKey(provider, "local-a");
		expect((await check()).status).toBe(200);
		for (const [response, status] of [
			[new Response(null, { status: 403 }), 403],
			[Response.json({ data: [{ id: "unlisted" }] }), 422],
			[Response.json({ error: "unavailable" }), 502],
		] as const) {
			lookup.mockResolvedValueOnce(response);
			expect((await check()).status).toBe(status);
			expect(auth.models.getModels(provider).map((m) => m.id)).toEqual([first.id]);
		}
		await auth.saveApiKey(provider, "local-b");
		expect(auth.models.getModels(provider)).toContainEqual(second);
		await auth.init();
		expect(auth.models.getModels(provider)).toContainEqual(second);
		expect((await check()).status).toBe(200);
		await auth.removeConnection(provider);
		expect(auth.models.getModels(provider)).toContainEqual(second);
	} finally {
		await close();
	}
});

it("rejects late replies for a replaced account and cancels an outstanding check on reset", async () => {
	const { app, auth, first, second, check, lookup, reset, close } = await account();
	try {
		await auth.saveApiKey(provider, "local-a");
		for (const action of ["change", "reset", "other writer", "close"]) {
			const started = Promise.withResolvers<void>();
			const release = Promise.withResolvers<Response>();
			lookup.mockImplementationOnce(() => {
				started.resolve();
				return release.promise;
			});
			const pending = check();
			await Promise.race([
				started.promise,
				pending.then(async (response) => {
					throw new Error(await response.text());
				}),
			]);
			expect((await check()).status).toBe(409);
			if (action === "change") await auth.saveApiKey(provider, "local-b");
			else if (action === "other writer") {
				const db = app.host.db;
				await new SqliteCredentialStore(db.sqlite, new SecretBox(db.dataDir)).modify(provider, async () => ({
					type: "api_key",
					key: "local-c",
				}));
			} else if (action === "close") auth.close();
			else expect((await reset()).status).toBe(200);
			release.resolve(Response.json({ data: [{ id: first.id }] }));
			expect((await pending).status).toBe(409);
			expect(auth.models.getModels(provider)).toContainEqual(second);
		}
	} finally {
		await close();
	}
});

it("adds account catalogs to an existing credential without changing it and recovers from damaged selections", async () => {
	const { app, auth, first, second, check, keys, close } = await account();
	const db = app.host.db;
	const secrets = new SecretBox(db.dataDir);
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	try {
		await auth.saveApiKey(provider, "old-key");
		await db.sqlite.exec(
			"ALTER TABLE tome_app_credentials DROP COLUMN catalog_enc; ALTER TABLE tome_app_channels DROP COLUMN search_text; DELETE FROM tome_app_migrations WHERE id>=24;",
		);
		await db.sqlite.transaction(initializeWorkspaceSchema);
		await auth.init();
		expect(keys).toEqual([]);
		expect((await check()).status).toBe(200);
		expect(keys).toEqual(["Bearer old-key"]);
		const row = await db.sqlite.get<{ catalog_enc: string }>(
			"SELECT catalog_enc FROM tome_app_credentials WHERE provider_id=?",
			provider,
		);
		expect(row?.catalog_enc).not.toContain(first.id);
		expect(row?.catalog_enc).not.toContain("old-key");
		for (const value of [
			"broken",
			secrets.encrypt("{}"),
			secrets.encrypt(JSON.stringify([{ id: "retired", cost: first.cost, contextWindow: 100, maxTokens: 40 }])),
		]) {
			await db.sqlite.run("UPDATE tome_app_credentials SET catalog_enc=? WHERE provider_id=?", value, provider);
			await auth.init();
			expect(warning).toHaveBeenCalledWith(expect.stringContaining("Could not restore OpenRouter models"));
			warning.mockClear();
			expect(auth.models.getModels(provider)).toContainEqual(second);
		}
		expect((await check()).status).toBe(200);
		expect(keys).toEqual(["Bearer old-key", "Bearer old-key"]);
	} finally {
		warning.mockRestore();
		await close();
	}
});

it("checks the reconnected account without waiting for the old model list", async () => {
	const { auth, first, second, lookup, check, close } = await account();
	const started = Promise.withResolvers<void>();
	const delivery = Promise.withResolvers<Response>();
	let cancelled = 0;
	try {
		await auth.saveApiKey(provider, "initial");
		lookup.mockImplementationOnce(() => {
			started.resolve();
			return delivery.promise;
		});
		const pending = auth.setAccountModels(true).catch((error: unknown) => error);
		await started.promise;
		await auth.saveApiKey(provider, "changed");
		const fresh = await check();
		delivery.resolve(
			new Response(
				new ReadableStream({
					cancel() {
						cancelled++;
					},
				}),
			),
		);
		expect(fresh.status).toBe(200);
		expect(await pending).toMatchObject({ status: 409 });
		await new Promise<void>((resolve) => setImmediate(resolve));
		expect(cancelled).toBe(1);
		expect(auth.models.getModels(provider).map((m) => m.id)).toEqual([first.id]);
		expect(auth.models.getModel(provider, second.id)).toBeUndefined();
	} finally {
		delivery.resolve(new Response(null, { status: 409 }));
		await close();
	}
});
