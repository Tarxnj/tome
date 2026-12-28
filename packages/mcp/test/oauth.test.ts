import { expect, it, vi } from "vitest";
import { beginMcpSignIn, refreshMcpGrant, McpSignInRequired } from "../src/oauth.ts";
import type { McpAuthorization } from "../src/client-entry.ts";

const issuer = "https://login.example";
const settings: McpAuthorization = {
	issuer,
	issuerRequired: true,
	supportsClientMetadata: false,
	resource: "https://docs.example/teams",
	tokenEndpoint: `${issuer}/token`,
	authorizationEndpoint: `${issuer}/consent?mode=select&scope=old`,
	registrationEndpoint: `${issuer}/register`,
	scope: "docs:read",
};
const redirect = "http://127.0.0.1:4021/callback";

function exchange() {
	const posts: URLSearchParams[] = [];
	let next: unknown = {
		token_type: "Bearer",
		access_token: "first",
		refresh_token: "renew",
		scope: "docs",
		expires_in: 120,
	};
	const fetch: typeof globalThis.fetch = async (url, init) => {
		expect(init?.redirect).toBe("error");
		expect(init?.credentials).toBe("omit");
		if (String(url) === settings.registrationEndpoint) {
			expect(JSON.parse(String(init?.body))).toMatchObject({
				client_name: "Test desktop",
				redirect_uris: [redirect],
				token_endpoint_auth_method: "none",
			});
			return Response.json(
				{ client_id: "local", redirect_uris: [redirect], token_endpoint_auth_method: "none" },
				{ status: 201 },
			);
		}
		expect(String(url)).toBe(settings.tokenEndpoint);
		posts.push(new URLSearchParams(String(init?.body)));
		return next instanceof Response ? next : Response.json(next);
	};
	return {
		posts,
		fetch,
		respond: (value: unknown) => {
			next = value;
		},
	};
}

function code(url: string) {
	const state = new URL(url).searchParams.get("state");
	if (!state) throw new Error("missing sign-in state");
	return new URLSearchParams({ state, code: "granted", iss: issuer });
}

it("registers a public client, completes once and carries a rotated grant forward", async () => {
	const http = exchange();
	const sent: string[] = [];
	const options = {
		fetch: http.fetch,
		redirect,
		clientName: "Test desktop",
		checkEndpoint: (u: URL) => {
			sent.push(u.href);
		},
	};
	const attempt = await beginMcpSignIn(settings, options);
	const params = new URL(attempt.url).searchParams;
	expect(Object.fromEntries(params)).toMatchObject({
		redirect_uri: redirect,
		client_id: "local",
		resource: settings.resource,
		scope: "docs:read",
		code_challenge_method: "S256",
		mode: "select",
	});
	expect(JSON.stringify(attempt)).not.toContain("verifier");
	const callback = code(attempt.url);
	const accepted = attempt.complete(callback);
	await expect(attempt.complete(callback)).rejects.toThrow(/used/);
	const grant = await accepted;
	expect(grant).toMatchObject({
		issuer,
		resource: settings.resource,
		clientId: "local",
		access: "first",
		refresh: "renew",
		expires: expect.any(Number),
		scope: "docs",
		redirect,
	});
	expect(http.posts).toHaveLength(1);
	const body = http.posts[0];
	expect(body?.get("code_verifier")?.length).toBeGreaterThanOrEqual(43);
	expect(body?.get("resource")).toBe(settings.resource);
	expect(sent).toEqual(
		expect.arrayContaining([settings.authorizationEndpoint, settings.tokenEndpoint, settings.registrationEndpoint]),
	);
	http.respond({ token_type: "bearer", access_token: "second", refresh_token: "rotated" });
	const second = await refreshMcpGrant(grant, options);
	expect(second).toMatchObject({ access: "second", refresh: "rotated", scope: "docs" });
	expect(second).not.toHaveProperty("expires");
	http.respond({ token_type: "Bearer", access_token: "final" });
	vi.stubGlobal("fetch", http.fetch);
	const third = await refreshMcpGrant(second).finally(() => vi.unstubAllGlobals());
	expect(third.refresh).toBe("rotated");
	expect(http.posts.at(-1)?.get("refresh_token")).toBe("rotated");
	expect(http.posts.at(-1)?.get("resource")).toBe(settings.resource);
	http.respond(Response.json({ error: "invalid_grant" }, { status: 400 }));
	await expect(refreshMcpGrant(third, options)).rejects.toBeInstanceOf(McpSignInRequired);
	http.respond(Response.json({ error: "temporarily_unavailable" }, { status: 503 }));
	await expect(refreshMcpGrant(third, options)).rejects.not.toBeInstanceOf(McpSignInRequired);
});
it("recognizes a rejected grant when the token service also sends an HTTP challenge", async () => {
	const http = exchange();
	const options = { fetch: http.fetch, redirect, client: { clientId: "first" } };
	const attempt = await beginMcpSignIn(settings, options);
	const grant = await attempt.complete(code(attempt.url));
	const headers = { "WWW-Authenticate": 'Basic realm="token"' };
	http.respond(Response.json({ error: "invalid_client" }, { status: 401, headers }));
	await expect(refreshMcpGrant(grant, options)).rejects.toBeInstanceOf(McpSignInRequired);
	http.respond(Response.json({ error: "temporarily_unavailable" }, { status: 503, headers }));
	await expect(refreshMcpGrant(grant, options)).rejects.not.toBeInstanceOf(McpSignInRequired);
});

it.each(["state", "iss"])("refuses a mismatched %s without sending credentials", async (field) => {
	const http = exchange();
	const session = await beginMcpSignIn(settings, {
		redirect,
		client: { clientId: "known", secret: "never in browser" },
		fetch: http.fetch,
	});
	expect(decodeURIComponent(session.url)).not.toContain("never");
	const response = code(session.url);
	response.set(field, "invalid");
	await expect(session.complete(response)).rejects.toThrow();
	expect(http.posts).toHaveLength(0);
});
it("requires a suitable callback and checks endpoints before sending an existing credential", async () => {
	const http = exchange();
	const opts = {
		redirect,
		client: { clientId: "known", secret: "confidential", authMethod: "client_secret_post" as const },
		fetch: http.fetch,
	};
	await expect(beginMcpSignIn(settings, { ...opts, redirect: "http://example.test/unsafe" })).rejects.toThrow(/HTTPS/);
	const session = await beginMcpSignIn(settings, opts);
	const callback = code(session.url);
	http.respond({ token_type: "Bearer", access_token: "valid" });
	const grant = await session.complete(callback);
	expect(http.posts[0]?.get("client_secret")).toBe("confidential");
	await expect(refreshMcpGrant(grant, opts)).rejects.toBeInstanceOf(McpSignInRequired);
	const checkEndpoint = vi.fn(() => {
		throw new Error("host denied");
	});
	await expect(refreshMcpGrant({ ...grant, refresh: "unused" }, { ...opts, checkEndpoint })).rejects.toThrow(
		"host denied",
	);
	expect(http.posts).toHaveLength(1);
});

it.each([
	{ token_endpoint_auth_method: "client_secret_basic" },
	{ redirect_uris: ["https://elsewhere.invalid/return"] },
	{ redirect_uris: [] },
])("rejects an incompatible registration before opening a browser %o", async (overrides) => {
	const fetch = async () =>
		Response.json(
			{
				client_id: "local",
				redirect_uris: [redirect],
				token_endpoint_auth_method: "none",
				...overrides,
			},
			{ status: 201 },
		);
	await expect(beginMcpSignIn(settings, { redirect, fetch })).rejects.toThrow(/register|redirect|callback/i);
});
it("validates destinations and state before requesting approval", async () => {
	const request = vi.fn(exchange().fetch);
	const options = { redirect, fetch: request };
	await expect(beginMcpSignIn(settings, { ...options, state: "" })).rejects.toThrow(/state/);
	await expect(beginMcpSignIn({ ...settings, tokenEndpoint: "http://other.invalid/token" }, options)).rejects.toThrow(
		/HTTPS/,
	);
	await expect(beginMcpSignIn({ ...settings, issuer: "https://issuer.example/?new" }, options)).rejects.toThrow(
		/issuer/,
	);
	expect(request).not.toHaveBeenCalled();
});

it.each([
	[redirect, "native"],
	["https://localhost:4500/redirect", "native"],
	["https://app.example/callback", "web"],
])("registers a suitable application type for %s", async (callback, kind) => {
	let registration: unknown;
	const session = await beginMcpSignIn(settings, {
		redirect: callback,
		fetch: async (_url, options) => {
			registration = JSON.parse(String(options?.body));
			return Response.json(
				{ client_id: "registered", redirect_uris: [callback], application_type: kind },
				{ status: 201 },
			);
		},
	});
	expect(registration).toMatchObject({ application_type: kind, redirect_uris: [callback] });
	expect(new URL(session.url).searchParams.get("redirect_uri")).toBe(callback);
});

it("applies the sign-in response limit to registration, exchange and renewal as well as discovery", async () => {
	const padding = "a".repeat(1_048_576);
	await expect(
		beginMcpSignIn(settings, {
			redirect,
			fetch: async () => Response.json({ client_id: "ok", padding }, { status: 201 }),
		}),
	).rejects.toThrow(/too large/);
	const http = exchange();
	const options = { redirect, fetch: http.fetch, client: { clientId: "registered" } };
	const session = await beginMcpSignIn(settings, options);
	const grant = await session.complete(code(session.url));
	http.respond({ access_token: "token", token_type: "Bearer", padding });
	const retry = await beginMcpSignIn(settings, options);
	await expect(retry.complete(code(retry.url))).rejects.toThrow(/too large/);
	await expect(refreshMcpGrant(grant, options)).rejects.toThrow(/too large/);
});

it("rejects an empty issuer even if the provider did not advertise issuer support", async () => {
	const http = exchange();
	const session = await beginMcpSignIn(
		{ ...settings, issuerRequired: false },
		{ redirect, fetch: http.fetch, client: { clientId: "registered" } },
	);
	const params = code(session.url);
	params.set("iss", "");
	await expect(session.complete(params)).rejects.toThrow(/iss/);
	expect(http.posts).toEqual([]);
});

it.each(["code", "state", "iss", "error", "access_token", "id_token", "refresh_token"])(
	"refuses an ambiguous return containing an extra %s before exchanging the code",
	async (field) => {
		const http = exchange();
		const session = await beginMcpSignIn(settings, { client: { clientId: "desktop" }, redirect, fetch: http.fetch });
		const response = code(session.url);
		response.append(field, "other");
		await expect(session.complete(response)).rejects.toThrow();
		await expect(session.complete(code(session.url))).rejects.toThrow(/used/);
		expect(http.posts).toHaveLength(0);
	},
);

it("cancels a slow token response even when the response stream ignores the signal", async () => {
	const started = Promise.withResolvers<void>();
	const ctrl = new AbortController();
	let stopped = false;
	const stream = new ReadableStream<Uint8Array>(
		{
			pull: () => started.resolve(),
			cancel() {
				stopped = true;
			},
		},
		{ highWaterMark: 0 },
	);
	const attempt = await beginMcpSignIn(settings, {
		client: { clientId: "public" },
		redirect,
		signal: ctrl.signal,
		fetch: async () => new Response(stream, { headers: { "content-type": "application/json" } }),
	});
	const pending = attempt.complete(code(attempt.url)).catch((e: unknown) => e);
	await started.promise;
	const stop = new Error("Owner cancelled");
	ctrl.abort(stop);
	try {
		expect(await Promise.race([pending, new Promise((resolve) => setImmediate(() => resolve("blocked")))])).toBe(
			stop,
		);
		expect(stopped).toBe(true);
	} finally {
		if (!stopped) await stream.cancel().catch(() => undefined);
	}
});

it.each([
	{ supported: ["client_secret_basic"], method: "client_secret_basic" },
	{ supported: ["client_secret_post"], method: "client_secret_post" },
	{ supported: ["client_secret_post", "client_secret_basic"], method: "client_secret_basic" },
	{ supported: null, method: "client_secret_basic" },
])(
	"authenticates a registered client during exchange and renewal with $method ($supported)",
	async ({ supported, method }) => {
		const issued = exchange();
		const headers: (string | null)[] = [];
		const fetch: typeof globalThis.fetch = async (url, init) => {
			headers.push(new Headers(init?.headers).get("authorization"));
			return issued.fetch(url, init);
		};
		const client = { clientId: "editor", secret: "test secret" };
		const session = await beginMcpSignIn(
			{ ...settings, ...(supported && { tokenEndpointAuthMethods: supported }) },
			{ client, redirect, fetch },
		);
		expect(session.url).not.toContain("secret");
		const original = await session.complete(code(session.url));
		const restored = structuredClone(original);
		await refreshMcpGrant(restored, { fetch });
		expect(issued.posts).toHaveLength(2);
		const basic = method === "client_secret_basic";
		expect(headers).toEqual(Array(2).fill(basic ? `Basic ${btoa("editor:test+secret")}` : null));
		for (const post of issued.posts) {
			expect(post.get("client_secret")).toBe(basic ? null : client.secret);
			expect(post.get("resource")).toBe(settings.resource);
		}
	},
);
it("stops before consent if a registration is missing or incompatible", async () => {
	const http = exchange();
	const { registrationEndpoint: _registration, ...manual } = settings;
	const options = { redirect, fetch: http.fetch };
	await expect(beginMcpSignIn(manual, options)).rejects.toThrow(/registered client ID/);
	await expect(beginMcpSignIn(manual, { ...options, client: { clientId: "  " } })).rejects.toThrow(
		/registered client ID/,
	);
	await expect(
		beginMcpSignIn(
			{ ...manual, tokenEndpointAuthMethods: ["private_key_jwt"] },
			{ ...options, client: { clientId: "local", secret: "unsent" } },
		),
	).rejects.toThrow(/authentication method/);
	expect(http.posts).toHaveLength(0);
});
it("rejects an empty token response and a non-bearer grant", async () => {
	for (const reply of [
		new Response(null, { status: 204 }),
		Response.json({ access_token: "unsupported", token_type: "DPoP" }),
	]) {
		const http = exchange();
		http.respond(reply);
		const session = await beginMcpSignIn(settings, { redirect, fetch: http.fetch, client: { clientId: "local" } });
		await expect(session.complete(code(session.url))).rejects.toThrow();
	}
});

it("preserves a registered method through renewal and renews existing form registrations", async () => {
	const http = exchange();
	const both = { ...settings, tokenEndpointAuthMethods: ["client_secret_basic", "client_secret_post"] };
	const client = { clientId: "editor", authMethod: "client_secret_post" as const };
	await expect(beginMcpSignIn(both, { client, redirect, fetch: http.fetch })).rejects.toThrow(/secret/);
	const initial = await beginMcpSignIn(both, { client: { ...client, secret: "value" }, redirect, fetch: http.fetch });
	const stored = await initial.complete(code(initial.url));
	const { authMethod, ...previous } = stored;
	expect(authMethod).toBe("client_secret_post");
	await refreshMcpGrant(stored, { fetch: http.fetch });
	await refreshMcpGrant(previous, { fetch: http.fetch });
	expect(http.posts.map((p) => p.get("client_secret"))).toEqual(["value", "value", "value"]);
});
