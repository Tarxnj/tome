import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventStreamCodec } from "@smithy/core/event-streams";
import { afterEach, expect, test, vi } from "vitest";
import { InMemoryCredentialStore } from "../src/auth/credential-store.ts";
import { createModels } from "../src/model-registry.ts";
import { amazonBedrockProvider } from "../src/providers/amazon-bedrock.ts";
import type { Model } from "../src/types.ts";

afterEach(() => vi.unstubAllEnvs());

test("selecting the Bedrock credential chain signs a collection request with its default SDK profile", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tome-bedrock-chain-"));
	const codec = new EventStreamCodec(
		(bytes) => new TextDecoder().decode(bytes),
		(text) => new TextEncoder().encode(text),
	);
	const frames = Object.entries({
		messageStart: { role: "assistant" },
		contentBlockDelta: { contentBlockIndex: 0, delta: { text: "ready" } },
		contentBlockStop: { contentBlockIndex: 0 },
		messageStop: { stopReason: "end_turn" },
	}).map(([type, value]) =>
		codec.encode({
			headers: {
				":message-type": { type: "string", value: "event" },
				":event-type": { type: "string", value: type },
				":content-type": { type: "string", value: "application/json" },
			},
			body: new TextEncoder().encode(JSON.stringify(value)),
		}),
	);
	const authorizations: (string | undefined)[] = [];
	const server = createServer((request, response) => {
		request.resume();
		request.once("end", () => {
			authorizations.push(request.headers.authorization);
			response.writeHead(200, { "content-type": "application/vnd.amazon.eventstream" });
			response.end(Buffer.concat(frames));
		});
	});
	try {
		const config = join(directory, "config"),
			credentials = join(directory, "credentials");
		await writeFile(config, "");
		await writeFile(
			credentials,
			"[default]\naws_access_key_id=fixture-access\naws_secret_access_key=fixture-secret\n",
		);
		for (const name of Object.keys(process.env))
			if (name.startsWith("AWS_") || /^(?:https?|all|no)_proxy$/i.test(name)) vi.stubEnv(name, undefined);
		for (const [name, value] of Object.entries({
			AWS_CONFIG_FILE: config,
			AWS_SHARED_CREDENTIALS_FILE: credentials,
			AWS_EC2_METADATA_DISABLED: "true",
			AWS_MAX_ATTEMPTS: "1",
			AWS_REGION: "us-east-1",
			AWS_BEDROCK_FORCE_HTTP1: "1",
		}))
			vi.stubEnv(name, value);
		server.listen(0, "127.0.0.1");
		await once(server, "listening");
		const address = server.address();
		if (!address || typeof address === "string") throw new Error("The SDK fixture needs a local TCP address");
		const store = new InMemoryCredentialStore(),
			models = createModels({ credentials: store }),
			provider = amazonBedrockProvider();
		models.setProvider(provider);
		expect(await models.checkAuth(provider.id)).toBeUndefined();
		expect(
			await models.login(provider.id, "api_key", {
				prompt: async (prompt) => (prompt.type === "select" ? "credential-chain" : ""),
				notify() {},
			}),
		).toEqual({ type: "api_key" });
		expect(await store.read(provider.id)).toEqual({ type: "api_key" });
		expect(await models.checkAuth(provider.id)).toEqual({ type: "api_key", source: "stored credential" });
		expect(await models.getAuth(provider.id, { apiKey: "" })).toBeUndefined();
		const base = provider.getModels()[0];
		if (!base) throw new Error("The Bedrock catalog must contain a model");
		const model: Model<"bedrock-converse-stream"> = {
			...base,
			id: "fixture-model",
			baseUrl: `http://127.0.0.1:${address.port}`,
		};
		const result = await models.completeSimple(
			model,
			{ messages: [{ role: "user", content: "Hello", timestamp: 0 }] },
			{ signal: AbortSignal.timeout(5000) },
		);
		expect(result).toMatchObject({ stopReason: "stop", content: [{ type: "text", text: "ready" }] });
		expect(authorizations).toEqual([expect.stringContaining("Credential=fixture-access/")]);
	} finally {
		server.closeAllConnections();
		if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
		await rm(directory, { recursive: true, force: true });
	}
});
