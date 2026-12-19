import { expectPresent } from "../../../test/expect-present.ts";
import { request as httpRequest } from "node:http";
import { expect, it } from "vitest";
import { codexAccount } from "../src/api/openai/codex-protocol.ts";
import { startOAuthCallbackServer, waitForCallbackOrManualInput } from "../src/auth/oauth/callback-server.ts";
import { createModels, createProvider } from "../src/model-registry.ts";
import { fauxProvider } from "../src/providers/faux.ts";

it("decodes base64url JWT payloads containing - and _ and UTF-8 bytes in codexAccount", () => {
	const payload = {
		"https://api.openai.com/auth": { chatgpt_account_id: "acct_??>>_é" },
		pad: ">>>???~~~",
	};
	const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
	expect(encoded).toMatch(/[-_]/);
	expect(codexAccount(`hdr.${encoded}.sig`)).toBe("acct_??>>_é");
});

it("handles malformed OAuth callback URLs, forwards interaction.signal to manual prompt, and keeps minted callback credentials", async () => {
	const completeEntered = Promise.withResolvers<void>();
	const completeRelease = Promise.withResolvers<void>();
	const server = await startOAuthCallbackServer({
		providerName: "Test",
		host: "127.0.0.1",
		port: 0,
		path: "/cb",
		complete: async (code) => {
			completeEntered.resolve();
			await completeRelease.promise;
			return `cred:${code}`;
		},
	});
	let cbReq: Promise<Response> | undefined;
	try {
		const port = Number(new URL(server.redirectUri).port);
		const badStatus = await new Promise<number>((resolve, reject) => {
			const req = httpRequest({ hostname: "127.0.0.1", port, path: "http://[", timeout: 200 }, (res) => {
				res.resume();
				resolve(res.statusCode ?? 0);
			});
			req.on("timeout", () => {
				req.destroy(new Error("Callback server hung on malformed URL"));
			});
			req.on("error", reject);
			req.end();
		});
		expect(badStatus).toBe(400);

		cbReq = fetch(`${server.redirectUri}?code=good`);
		await completeEntered.promise;
		const waitPromise = waitForCallbackOrManualInput(
			{
				signal: new AbortController().signal,
				notify() {},
				async prompt() {
					throw new Error("prompt closed");
				},
			},
			server,
			{ message: "Code", placeholder: "code" },
		);
		await new Promise((resolve) => setTimeout(resolve, 10));
		completeRelease.resolve();
		const result = await waitPromise;
		expect((await cbReq).status).toBe(200);
		expect(result).toEqual({ type: "callback", value: "cred:good" });
	} finally {
		completeRelease.resolve();
		server.close();
		await cbReq?.catch(() => {});
	}

	const outer = new AbortController();
	let seenSignal: AbortSignal | undefined;
	const pending = waitForCallbackOrManualInput(
		{
			signal: outer.signal,
			notify() {},
			prompt(p) {
				seenSignal = p.signal;
				return new Promise((_resolve, reject) => {
					p.signal?.addEventListener("abort", () => reject(new Error("aborted")));
				});
			},
		},
		undefined,
		{ message: "Code", placeholder: "code" },
	);
	await Promise.resolve();
	outer.abort();
	await expect(pending).rejects.toThrow("aborted");
	expect(seenSignal?.aborted).toBe(true);
});

it("merges Provider.headers in getAuth and returns [] for getAvailable('')", async () => {
	const faux = fauxProvider();
	const custom = createProvider({
		id: "hdr-prov",
		headers: { "X-Provider": "from-provider" },
		auth: { apiKey: { name: "Static", resolve: async () => ({ auth: { apiKey: "k" } }) } },
		models: [{ ...faux.getModel(), provider: "hdr-prov" }],
		api: faux.provider,
	});
	const models = createModels();
	models.setProvider(custom);
	const auth = await models.getAuth(expectPresent(custom.getModels()[0]));
	expect(auth?.auth.headers).toEqual({ "X-Provider": "from-provider" });
	expect(await models.getAvailable("")).toEqual([]);
});
