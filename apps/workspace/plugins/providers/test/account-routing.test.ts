import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	fauxAssistantMessage,
	fauxProvider,
	type AuthInteraction,
	type Credential,
	type OAuthCredential,
} from "@tome/ai";
import { expect, it, vi } from "vitest";
import { assertPresent } from "../../../../../test/expect-present.ts";
import { type TomeServerInstance, createTomeServer } from "../../../src/http/http-server.js";
import { SecretBox } from "../../../src/security.js";
import { SqliteCredentialStore } from "../../../src/storage/credential-store.js";

it("routes two signed-in accounts through execution, restart, renewal and disconnection", async () => {
	const dir = mkdtempSync(join(tmpdir(), "tome-account-routing-"));
	const requests: { provider: string; model: string; key: string | undefined }[] = [];
	const release = Promise.withResolvers<void>();
	let held = true;
	let live: TomeServerInstance | undefined;
	const account = (id: string) => {
		const faux = fauxProvider({
			provider: id,
			models: [
				{ id: "shared", name: "Shared model" },
				{ id: "focused", name: "Focused model" },
			],
		});
		let signIns = 0;
		const credential = (generation: number): OAuthCredential => ({
			type: "oauth",
			access: `${id}-access-${generation}`,
			refresh: `${id}-refresh-${generation}`,
			expires: Date.now() + 3_600_000,
			availableModelIds: ["shared", "focused"],
		});
		const refresh = vi.fn(
			async (previous: OAuthCredential): Promise<OAuthCredential> => ({
				...previous,
				access: `${id}-renewed`,
				refresh: `${id}-rotated`,
				expires: Date.now() + 3_600_000,
				availableModelIds: ["shared"],
			}),
		);
		const provider = {
			...faux.provider,
			auth: {
				oauth: {
					name: id,
					async login(interaction: AuthInteraction) {
						const code = await interaction.prompt({ type: "manual_code", message: `Connect ${id}` });
						if (code !== `${id}-code`) throw new Error("Wrong account code");
						return credential(++signIns);
					},
					refresh,
					toAuth: async (value: OAuthCredential) => ({ apiKey: value.access }),
				},
			},
			filterModels: (models: ReturnType<typeof faux.provider.getModels>, value: Credential | undefined) => {
				const available = value?.type === "oauth" ? value.availableModelIds : undefined;
				return models.filter((model) => Array.isArray(available) && available.includes(model.id));
			},
		};
		const reply = () =>
			faux.appendResponses([
				async (_context, options, _state, model) => {
					requests.push({ provider: model.provider, model: model.id, key: options?.apiKey });
					if (held) await release.promise;
					return fauxAssistantMessage(`${model.provider}:${model.id}`);
				},
			]);
		return { id, provider, refresh, reply };
	};
	const alpha = account("account-alpha");
	const beta = account("account-beta");
	const originalFetch = globalThis.fetch;
	const network = vi.spyOn(globalThis, "fetch").mockImplementation((input, init) => {
		const url = new URL(input instanceof Request ? input.url : String(input));
		if (url.hostname !== "127.0.0.1") throw new Error("Unexpected external request");
		return originalFetch(input, init);
	});
	const start = async () => {
		live = await createTomeServer({
			port: 0,
			dataDir: dir,
			useLock: false,
			webDistDir: null,
			appExtensions: [
				{
					name: "account-fixture",
					start({ auth }) {
						auth.models.clearProviders();
						for (const item of [alpha, beta]) auth.models.setProvider(item.provider);
						return {};
					},
				},
			],
		});
		return live;
	};
	const call = (path: string, init: RequestInit = {}) => {
		assertPresent(live);
		return fetch(live.url + path, {
			...init,
			headers: { "x-tome-token": live.token, "content-type": "application/json", ...init.headers },
		});
	};
	const post = (path: string, body: object = {}) => call(path, { method: "POST", body: JSON.stringify(body) });
	const begin = async (provider: string) => {
		const response = await post("/api/ai/oauth/start", { provider });
		expect(response.status).toBe(200);
		const { id } = await response.json();
		if (typeof id !== "string") throw new Error("Missing sign-in ID");
		return id;
	};
	const complete = async (provider: string, id: string) => {
		const { promptId } = await (await call(`/api/ai/oauth/${id}`)).json();
		expect((await post(`/api/ai/oauth/${id}/submit`, { code: `${provider}-code`, promptId })).status).toBe(200);
		await expect.poll(async () => (await (await call(`/api/ai/oauth/${id}`)).json()).status).toBe("completed");
	};
	const settle = async (channel: string, provider: string, model: string) => {
		assertPresent(live);
		const host = live;
		await expect.poll(() => host.runtime.isChannelRunning(channel)).toBe(false);
		const detail = await host.runtime.getChannelDetail(channel);
		expect(detail?.channel).toMatchObject({ modelProvider: provider, modelId: model });
		expect(detail?.messages.at(-1)?.content).toBe(`${provider}:${model}`);
		return detail;
	};
	try {
		await start();
		const sessions = await Promise.all([begin(alpha.id), begin(beta.id)]);
		for (const id of sessions)
			expect(await (await call(`/api/ai/oauth/${id}`)).json()).toMatchObject({ status: "waiting_code" });
		await Promise.all([complete(alpha.id, sessions[0]), complete(beta.id, sessions[1])]);
		expect((await post("/api/ai/default", { provider: alpha.id, modelId: "shared" })).status).toBe(200);
		const catalogue = await (await call("/api/models/catalogue")).json();
		expect(catalogue).toMatchObject({ defaultProvider: alpha.id, defaultModel: "shared", needsSetup: false });
		expect(catalogue.connections).toHaveLength(2);
		for (const item of catalogue.connections) expect(item).toMatchObject({ ready: true, login: "oauth" });
		expect(JSON.stringify(catalogue)).not.toMatch(/access-|refresh-|code/);

		alpha.reply();
		beta.reply();
		const openings = await Promise.all([
			post("/api/channels", { message: "Use the default account" }),
			post("/api/channels", { provider: beta.id, message: "Use the other account" }),
		]);
		for (const response of openings) expect(response.status).toBe(201);
		const [first, second] = await Promise.all(openings.map((response) => response.json()));
		await expect.poll(() => requests.length).toBe(2);
		expect(requests).toEqual(
			expect.arrayContaining([
				{ provider: alpha.id, model: "shared", key: `${alpha.id}-access-1` },
				{ provider: beta.id, model: "shared", key: `${beta.id}-access-1` },
			]),
		);
		held = false;
		release.resolve();
		await Promise.all([settle(first.channel.id, alpha.id, "shared"), settle(second.channel.id, beta.id, "shared")]);

		expect(
			(
				await call(`/api/channels/${second.channel.id}`, {
					method: "PATCH",
					body: JSON.stringify({ modelProvider: beta.id, modelId: "focused" }),
				})
			).status,
		).toBe(200);
		beta.reply();
		expect(
			(await post(`/api/channels/${second.channel.id}/messages`, { content: "Use the explicit model" })).status,
		).toBe(200);
		await settle(second.channel.id, beta.id, "focused");
		await live?.close();
		live = undefined;
		const restarted = await start();
		expect(await restarted.db.getSettings()).toMatchObject({ defaultProvider: alpha.id, defaultModel: "shared" });
		beta.reply();
		expect(
			(await post(`/api/channels/${second.channel.id}/messages`, { content: "Continue after restart" })).status,
		).toBe(200);
		await settle(second.channel.id, beta.id, "focused");
		expect(requests.at(-1)).toEqual({ provider: beta.id, model: "focused", key: `${beta.id}-access-1` });

		const credentials = new SqliteCredentialStore(restarted.db.sqlite, new SecretBox(dir));
		await credentials.modify(beta.id, async (value) => {
			if (value?.type !== "oauth") throw new Error("Missing saved sign-in");
			return { ...value, expires: 0 };
		});
		const before = await restarted.runtime.getChannelDetail(second.channel.id);
		const previousCalls = requests.length;
		const unavailable = await post(`/api/channels/${second.channel.id}/messages`, {
			content: "Keep the unavailable choice",
		});
		expect(unavailable.status).toBe(400);
		expect(await unavailable.json()).toMatchObject({ error: expect.stringMatching(/selected model/i) });
		expect(requests).toHaveLength(previousCalls);
		const rejected = await restarted.runtime.getChannelDetail(second.channel.id);
		expect(rejected?.messages).toEqual(before?.messages);
		expect(rejected?.channel).toMatchObject({ modelProvider: beta.id, modelId: "focused" });
		expect(beta.refresh).toHaveBeenCalledTimes(1);
		expect(alpha.refresh).not.toHaveBeenCalled();
		beta.reply();
		expect(
			(
				await post(`/api/channels/${second.channel.id}/messages`, {
					content: "Use an available model",
					modelId: "shared",
				})
			).status,
		).toBe(200);
		await settle(second.channel.id, beta.id, "shared");
		expect(requests.at(-1)).toEqual({ provider: beta.id, model: "shared", key: `${beta.id}-renewed` });
		expect(await credentials.read(beta.id)).toMatchObject({
			access: `${beta.id}-renewed`,
			refresh: `${beta.id}-rotated`,
		});

		const disconnected = await call(`/api/ai/connections/${beta.id}`, { method: "DELETE" });
		expect(disconnected.status).toBe(200);
		expect(await disconnected.json()).toMatchObject({
			defaultProvider: alpha.id,
			connections: [expect.objectContaining({ id: alpha.id, ready: true })],
		});
		expect(await credentials.read(beta.id)).toBeUndefined();
		const disconnectedCalls = requests.length;
		expect(
			(await post(`/api/channels/${second.channel.id}/messages`, { content: "Do not switch accounts" })).status,
		).toBe(400);
		expect(requests).toHaveLength(disconnectedCalls);
		alpha.reply();
		expect(
			(await post(`/api/channels/${first.channel.id}/messages`, { content: "The first account still works" }))
				.status,
		).toBe(200);
		await settle(first.channel.id, alpha.id, "shared");
		expect(requests.at(-1)).toEqual({ provider: alpha.id, model: "shared", key: `${alpha.id}-access-1` });
		await complete(beta.id, await begin(beta.id));
		beta.reply();
		expect(
			(await post(`/api/channels/${second.channel.id}/messages`, { content: "Continue with the new sign-in" }))
				.status,
		).toBe(200);
		const final = await settle(second.channel.id, beta.id, "shared");
		expect(requests.at(-1)).toEqual({ provider: beta.id, model: "shared", key: `${beta.id}-access-2` });
		expect(JSON.stringify(final)).not.toMatch(/access-|refresh-|rotated/);
	} finally {
		held = false;
		release.resolve();
		try {
			await live?.close();
		} finally {
			network.mockRestore();
			rmSync(dir, { recursive: true, force: true });
		}
	}
});
