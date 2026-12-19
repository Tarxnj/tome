import { assertPresent, expectPresent } from "../../../test/expect-present.ts";
import { describe, expect, it, vi } from "vitest";
import { Type } from "typebox";
import { registerLazyOAuthFlows } from "../src/lazy-oauth.ts";
import { stream, streamSimple } from "../src/api/google/interactions.ts";
import { googlePlanAuth } from "../src/auth/oauth/google-ai-ultra.ts";
import { googleAiUltraProvider } from "../src/providers/google-ai-ultra.ts";
import { fauxAssistantMessage, fauxProvider, fauxText } from "../src/providers/faux.ts";
import { GOOGLE_AI_ULTRA_MODELS } from "../src/providers/google-ai-ultra.models.ts";
import { normalizeContext } from "../src/utils/transcript.ts";
import { isRetryableAssistantError } from "../src/utils/retry.ts";
const model = GOOGLE_AI_ULTRA_MODELS["gemini-4-neon"];
const context = normalizeContext({ messages: [{ role: "user", content: "What is the weather?", timestamp: 0 }] });
const events = (values: readonly unknown[]) =>
	new Response(values.map((value) => `data: ${JSON.stringify(value)}\n\n`).join(""), {
		headers: { "content-type": "text/event-stream" },
	});
const issuerKey = crypto.subtle.generateKey(
	{ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
	true,
	["sign", "verify"],
);
const account = { clientId: "test-client", clientSecret: "test-secret" };

describe("Google plan provider", () => {
	it("rejects malformed step data and token counts, and skips unrelated events", async () => {
		const complete = { event_type: "interaction.completed", interaction: { status: "completed" } };
		const run = (frames: unknown[]) =>
			stream(model, context, {
				headers: { authorization: "Bearer local-test" },
				fetch: async () => events([...frames, complete]),
			}).result();
		expect((await run([{ event_type: "interaction.status_update" }])).stopReason).toBe("stop");
		for (const frame of [
			{},
			{ event_type: "step.stop", index: -1 },
			{ event_type: "error", error: { message: 2 } },
			{ event_type: "step.delta", index: 0, delta: { type: "text", text: { value: 5 } } },
			{ event_type: "step.start", index: 0, step: { type: "function_call", name: "malformed", arguments: [] } },
			{ ...complete, interaction: { status: "completed", usage: { total_tokens: "12" } } },
		]) {
			const result = await run([frame]);
			expect(result.stopReason).toBe("error");
			expect(result.errorMessage).toContain("Invalid interaction");
		}
	});

	it("publishes an opt-in catalog and preserves discovery metadata", () => {
		const provider = googleAiUltraProvider(account);
		expect(
			provider
				.getModels()
				.map((item) => item.id)
				.sort(),
		).toEqual(["gemini-3.5-flash-lite", "gemini-4-carbon", "gemini-4-hydrogen", "gemini-4-neon"]);
		expect(provider.auth?.oauth?.signedInLabel).toContain("connected");
		const faux = fauxProvider({ models: [{ id: "local", rank: 2, label: "quantized" }] });
		expect(faux.provider.getModels()[0]).toMatchObject({ rank: 2, label: "quantized" });
	});
	it("streams signed thought, text, function arguments and accounts for cached and reasoning tokens", async () => {
		const history = [
			{ event_type: "step.start", index: 0, step: { type: "thought" } },
			{ event_type: "step.delta", index: 0, delta: { type: "thought_signature", signature: "test-signature" } },
			{ event_type: "step.stop", index: 0 },
			{ event_type: "step.start", index: 1, step: { type: "model_output" } },
			{ event_type: "step.delta", index: 1, delta: { type: "text", text: "Checking" } },
			{ event_type: "step.stop", index: 1 },
			{ event_type: "step.start", index: 2, step: { type: "function_call", id: "call-1", name: "weather" } },
			{ event_type: "step.delta", index: 2, delta: { type: "arguments_delta", arguments: '{"city":' } },
			{ event_type: "step.delta", index: 2, delta: { type: "arguments_delta", arguments: '"Oslo"}' } },
			{ event_type: "step.stop", index: 2 },
			{
				event_type: "interaction.completed",
				interaction: {
					id: "result",
					status: "requires_action",
					usage: {
						total_input_tokens: 8,
						total_cached_tokens: 2,
						total_thought_tokens: 3,
						total_output_tokens: 4,
						total_tokens: 15,
					},
				},
			},
		];
		const fn = vi.fn<typeof fetch>(async (input, init) => {
			expect(String(input)).toBe(`${model.baseUrl}/interactions:createPerUserQuota`);
			expect(new Headers(init?.headers).get("authorization")).toBe("Bearer local-test");
			expect(JSON.parse(String(init?.body))).toMatchObject({
				model: model.id,
				store: false,
				stream: true,
				input: [{ type: "user_input", content: [{ type: "text", text: "What is the weather?" }] }],
			});
			return events(history);
		});
		const result = await stream(model, context, {
			fetch: fn,
			headers: { Authorization: "Bearer local-test" },
		}).result();
		expect(result).toMatchObject({
			stopReason: "toolUse",
			responseId: "result",
			usage: { input: 6, cacheRead: 2, output: 7, reasoning: 3, totalTokens: 15 },
			content: [
				{ type: "thinking", thinkingSignature: "test-signature" },
				{ type: "text", text: "Checking" },
				{ type: "toolCall", name: "weather", arguments: { city: "Oslo" } },
			],
		});
	});
	it("continues a signed interaction with text and image results without leaking prior usage", async () => {
		const image = { type: "image" as const, mimeType: "image/png", data: "AA==" };
		const headers = { authorization: "Bearer local-test" };
		const first = await stream(model, context, {
			headers,
			fetch: async () =>
				events([
					{ event_type: "step.start", index: 0, step: { type: "thought", signature: "signed" } },
					{
						event_type: "step.delta",
						index: 0,
						delta: { type: "thought_summary", content: { type: "text", text: "checking" } },
					},
					{ event_type: "step.stop", index: 0 },
					{
						event_type: "step.start",
						index: 1,
						step: { type: "function_call", id: "a", name: "weather", arguments: { city: "Oslo" } },
					},
					{ event_type: "step.stop", index: 1 },
					{
						event_type: "step.start",
						index: 2,
						step: { type: "function_call", id: "b", name: "weather", arguments: { city: "Paris" } },
					},
					{ event_type: "step.stop", index: 2 },
					{
						event_type: "interaction.completed",
						interaction: { status: "completed", usage: { total_input_tokens: 5 } },
					},
				]),
		}).result();
		expect(first.stopReason).toBe("toolUse");
		const next = normalizeContext({
			systemPrompt: "Report only observed results",
			tools: [{ name: "weather", description: "Weather", parameters: Type.Object({ city: Type.String() }) }],
			messages: [
				{ role: "user", content: [image, { type: "text", text: "Compare" }], timestamp: 1 },
				first,
				{
					role: "toolResult",
					toolName: "weather",
					toolCallId: "a",
					content: [{ type: "text", text: "dry" }],
					isError: false,
					timestamp: 2,
				},
				{
					role: "toolResult",
					toolName: "weather",
					toolCallId: "b",
					content: [image],
					isError: false,
					timestamp: 3,
				},
			],
		});
		const fetch = vi.fn<typeof globalThis.fetch>(async () =>
			events([{ event_type: "interaction.completed", interaction: { status: "incomplete" } }]),
		);
		const result = await stream(model, next, { headers, fetch, toolChoice: "auto" }).result();
		expect(result).toMatchObject({ stopReason: "length", usage: { input: 0 } });
		expect(first.usage.input).toBe(5);
		expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toMatchObject({
			system_instruction: "Report only observed results",
			input: [
				{ type: "user_input", content: [{ type: "image", mime_type: "image/png" }, { text: "Compare" }] },
				{ type: "thought", signature: "signed", summary: [{ text: "checking" }] },
				{ type: "function_call", id: "a", arguments: { city: "Oslo" } },
				{ type: "function_call", id: "b", arguments: { city: "Paris" } },
				{ type: "function_result", call_id: "a", result: "dry" },
				{ type: "function_result", call_id: "b", result: [{ type: "image", data: "AA==" }] },
			],
			tools: [{ type: "function", name: "weather" }],
			generation_config: { tool_choice: "auto" },
		});
	});
	it("keeps plan limits terminal across both retry layers and rejects truncated interaction streams", async () => {
		const fn = vi.fn<typeof fetch>(
			async () => new Response('{"error":{"message":"Monthly allowance reached"}}', { status: 429 }),
		);
		const opts = { fetch: fn, headers: { authorization: "Bearer local-test" }, maxRetries: 2 };
		const limit = await stream(model, context, opts).result();
		expect(fn).toHaveBeenCalledTimes(1);
		expect(isRetryableAssistantError(limit)).toBe(false);
		expect(limit.errorMessage).toContain("Monthly allowance");
		const incomplete = await stream(model, context, {
			...opts,
			fetch: async () => events([{ event_type: "step.start", index: 0, step: { type: "model_output" } }]),
		}).result();
		expect(incomplete.stopReason).toBe("error");
	});
	it.each(["browser", "paste"] as const)(
		"exchanges the %s callback for a signed, quota-scoped credential",
		async (mode) => {
			const pair = await issuerKey;
			const jwk = {
				...(await crypto.subtle.exportKey("jwk", pair.publicKey)),
				alg: "RS256",
				kid: "test-signing-key",
				use: "sig",
			};
			let authorization: URL | undefined;
			const localFetch = globalThis.fetch;
			const remote = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
				if (String(url).endsWith("/certs")) return Response.json({ keys: [jwk] });
				expect(String(url)).toBe("https://oauth2.googleapis.com/token");
				const form = new URLSearchParams(String(init?.body));
				expect(form.get("code")).toBe("issued");
				expect(form.get("client_secret")).toBe(account.clientSecret);
				const digest = await crypto.subtle.digest(
					"SHA-256",
					new TextEncoder().encode(expectPresent(form.get("code_verifier"))),
				);
				assertPresent(authorization);
				expect(Buffer.from(digest).toString("base64url")).toBe(authorization.searchParams.get("code_challenge"));
				const now = Math.floor(Date.now() / 1000),
					encode = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
				const jwt =
					encode({ alg: "RS256", kid: jwk.kid }) +
					"." +
					encode({
						iss: "https://accounts.google.com",
						aud: account.clientId,
						sub: "test-user",
						iat: now,
						exp: now + 3600,
						nonce: authorization.searchParams.get("nonce"),
					});
				const signature = await crypto.subtle.sign(
					"RSASSA-PKCS1-v1_5",
					pair.privateKey,
					new TextEncoder().encode(jwt),
				);
				return Response.json({
					token_type: "Bearer",
					access_token: "access",
					refresh_token: "refresh",
					expires_in: 3600,
					scope: expectPresent(authorization).searchParams.get("scope"),
					id_token: `${jwt}.${Buffer.from(signature).toString("base64url")}`,
				});
			});
			let callback: Promise<Response> | undefined;
			function redirect() {
				assertPresent(authorization);
				const url = new URL(expectPresent(authorization.searchParams.get("redirect_uri")));
				url.searchParams.set("state", expectPresent(authorization.searchParams.get("state")));
				url.searchParams.set("code", "issued");
				return url;
			}
			try {
				const credential = await googlePlanAuth(account).login({
					signal: AbortSignal.timeout(5000),
					notify(event) {
						if (event.type === "auth_url") {
							authorization = new URL(event.url);
							if (mode === "browser") callback = localFetch(redirect());
						}
					},
					async prompt(prompt) {
						if (mode === "paste") return redirect().href;
						await new Promise<void>((resolve) =>
							prompt.signal?.addEventListener("abort", () => resolve(), { once: true }),
						);
						return "";
					},
				});
				expect(credential).toMatchObject({
					type: "oauth",
					access: "access",
					refresh: "refresh",
					privateKey: { kty: "EC", crv: "P-256" },
				});
				if (callback) expect((await callback).ok).toBe(true);
			} finally {
				remote.mockRestore();
			}
		},
	);
	it("binds a refresh to the saved key, corrects clock skew and answers a nonce challenge", async () => {
		const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
		const privateKey = await crypto.subtle.exportKey("jwk", pair.privateKey);
		const proofs: Array<Record<string, unknown>> = [];
		const transport = vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
			expect(String(url)).toBe("https://oauth2.googleapis.com/token");
			const proof = expectPresent(new Headers(init?.headers).get("dpop")).split(".");
			proofs.push(JSON.parse(Buffer.from(expectPresent(proof[1]), "base64url").toString()));
			expect(
				await crypto.subtle.verify(
					{ name: "ECDSA", hash: "SHA-256" },
					pair.publicKey,
					Buffer.from(expectPresent(proof[2]), "base64url"),
					new TextEncoder().encode(`${proof[0]}.${proof[1]}`),
				),
			).toBe(true);
			const res =
				proofs.length === 1
					? new Response(JSON.stringify({ error: "invalid_dpop_proof" }), {
							status: 400,
							headers: {
								"content-type": "application/json",
								date: new Date(Date.now() - 120_000).toUTCString(),
							},
						})
					: proofs.length === 2
						? new Response(JSON.stringify({ error: "use_dpop_nonce" }), {
								status: 400,
								headers: { "content-type": "application/json", "dpop-nonce": "challenge" },
							})
						: Response.json({ token_type: "Bearer", access_token: "refreshed", expires_in: 3600 });
			Object.defineProperty(res, "url", { value: String(url) });
			return res;
		});
		try {
			const auth = googlePlanAuth(account);
			const renewed = await auth.refresh(
				{ type: "oauth", access: "expired", refresh: "local", expires: 0, privateKey },
				new AbortController().signal,
			);
			expect(proofs).toHaveLength(3);
			expect(Number(expectPresent(proofs[0]).iat) - Number(expectPresent(proofs[2]).iat)).toBeGreaterThanOrEqual(
				119,
			);
			expect(proofs[2]).toMatchObject({ nonce: "challenge", htm: "POST" });
			expect(await auth.toAuth(renewed)).toEqual({ headers: { Authorization: "Bearer refreshed" } });
			expect(renewed.refresh).toBe("local");
		} finally {
			transport.mockRestore();
		}
	});
});

it("stops waiting for headers and discards late responses even when the transport ignores cancellation", async () => {
	const cancel = vi.fn();
	const delivery = Promise.withResolvers<Response>();
	const elapsed = Promise.withResolvers<void>();
	const pending = stream(model, context, {
		headers: { authorization: "Bearer local-test" },
		timeoutMs: 2,
		maxRetries: 0,
		fetch: async (_url, options) => {
			options?.signal?.addEventListener("abort", () => elapsed.resolve(), { once: true });
			return delivery.promise;
		},
	}).result();
	await elapsed.promise;
	const timeout = setTimeout(() => delivery.resolve(events([])), 1000);
	try {
		const result = await pending;
		expect(result.errorMessage).toContain("headers timed out");
	} finally {
		clearTimeout(timeout);
		delivery.resolve(new Response(new ReadableStream({ cancel })));
	}
	await vi.waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
});

it("keeps adjacent assistant text together across a follow-up and skips unknown steps", async () => {
	let payload: unknown;
	const history = normalizeContext({
		messages: [
			{ role: "user", content: "One", timestamp: 1 },
			fauxAssistantMessage([fauxText("A"), fauxText("B")]),
			{ role: "user", content: "Two", timestamp: 2 },
		],
	});
	const result = await streamSimple(model, history, {
		headers: { authorization: "Bearer local-test" },
		reasoning: "high",
		onPayload(value) {
			payload = value;
		},
		fetch: async () =>
			events([
				{ event_type: "step.start", index: 0, step: { type: "server_extension" } },
				{ event_type: "step.stop", index: 0 },
				{ event_type: "interaction.completed", interaction: { status: "completed" } },
			]),
	}).result();
	expect(result.stopReason).toBe("stop");
	expect(payload).toMatchObject({
		input: [
			{ type: "user_input" },
			{ type: "model_output", content: [{ text: "A" }, { text: "B" }] },
			{ type: "user_input" },
		],
		generation_config: { thinking_summaries: "auto" },
	});
});

it("reports HTTP, event and terminal failures separately", async () => {
	for (const [response, reason] of [
		[new Response("permission denied", { status: 403 }), "permission denied"],
		[events([{ event_type: "error", error: { message: "account suspended" } }]), "account suspended"],
		[events([{ event_type: "interaction.completed", interaction: { status: "failed" } }]), "status failed"],
	] as const) {
		const result = await stream(model, context, {
			headers: { authorization: "Bearer local-test" },
			maxRetries: 0,
			fetch: async () => response,
		}).result();
		expect(result.stopReason).toBe("error");
		expect(result.errorMessage).toContain(reason);
	}
});

it("requires a new sign-in when the saved key is missing in source and bundled apps", async () => {
	async function check() {
		const auth = expectPresent(googleAiUltraProvider(account).auth?.oauth);
		await expect(
			auth.refresh(
				{ type: "oauth", access: "expired", refresh: "offline", expires: 0 },
				new AbortController().signal,
			),
		).rejects.toThrow("sign-in must be renewed");
	}
	await check();
	registerLazyOAuthFlows();
	await check();
});
