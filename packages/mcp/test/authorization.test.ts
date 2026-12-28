import { expect, it, vi } from "vitest";
import { discoverMcpAuthorization, mcpAuthorizationChallenge } from "../src/client-entry.ts";

const resource = "https://issues.example/tools/mcp";
const issuer = "https://accounts.example/org";
const server = {
	issuer,
	authorization_endpoint: `${issuer}/login`,
	token_endpoint: `${issuer}/token`,
	code_challenge_methods_supported: ["S256"],
};
const metadata = {
	resource: "https://issues.example/tools",
	authorization_servers: [issuer],
	scopes_supported: ["read"],
};

function responses(...values: unknown[]) {
	const requests: string[] = [];
	const fetch: typeof globalThis.fetch = async (url, options) => {
		expect(options?.redirect).toBe("error");
		expect(new Headers(options?.headers).has("authorization")).toBe(false);
		requests.push(String(url));
		if (!values.length) throw new Error("Unexpected request");
		const next = values.shift();
		return next instanceof Response ? next : Response.json(next);
	};
	return { fetch, requests };
}

it("reads only the Bearer challenge and its quoted parameters, even with multiple authentication schemes", () => {
	const headers = new Headers();
	expect(mcpAuthorizationChallenge(headers)).toBeUndefined();
	headers.set("www-authenticate", 'Basic realm="MCP, Bearer scope=\\"wrong\\""');
	expect(mcpAuthorizationChallenge(headers)).toBeUndefined();
	headers.append(
		"www-authenticate",
		'bEaReR realm="people, teams", RESOURCE_METADATA="https://example.test/meta?a=1,b=2", scope  = "read send", error=insufficient_scope, Basic realm="next"',
	);
	expect(mcpAuthorizationChallenge(headers)).toEqual({
		resourceMetadata: "https://example.test/meta?a=1,b=2",
		scope: "read send",
		error: "insufficient_scope",
	});
	expect(mcpAuthorizationChallenge(new Headers({ "www-authenticate": "Bearer" }))).toEqual({});
});

it("resolves the resource and issuer by path, falls back to OpenID Connect and binds the resource identifier", async () => {
	const missing = () => new Response(null, { status: 404 });
	const { fetch, requests } = responses(missing(), metadata, missing(), missing(), server);
	const result = await discoverMcpAuthorization(resource, { fetch });
	expect(requests).toEqual([
		"https://issues.example/.well-known/oauth-protected-resource/tools/mcp",
		"https://issues.example/.well-known/oauth-protected-resource",
		"https://accounts.example/.well-known/oauth-authorization-server/org",
		"https://accounts.example/.well-known/openid-configuration/org",
		"https://accounts.example/org/.well-known/openid-configuration",
	]);
	expect(result).toMatchObject({ issuer, resource: metadata.resource, scope: "read" });
});

it("prefers an explicit resource challenge and requested scopes, and checks addresses before use", async () => {
	const { fetch, requests } = responses(metadata, { ...server, authorization_response_iss_parameter_supported: true });
	const checked: string[] = [];
	const url = "https://issues.example/meta?service=tools";
	const result = await discoverMcpAuthorization(resource, {
		fetch,
		challenge: { resourceMetadata: url, scope: "only-task" },
		checkEndpoint(u) {
			checked.push(u.href);
		},
	});
	expect(requests).toEqual([url, "https://accounts.example/.well-known/oauth-authorization-server/org"]);
	expect(checked).toEqual(expect.arrayContaining([...requests, server.authorization_endpoint, server.token_endpoint]));
	expect(result).toMatchObject({ scope: "only-task", issuerRequired: true });
});

it.each([
	["wrong audience", { ...metadata, resource: "https://issues.example/tool" }, server, /different MCP resource/],
	["different issuer", metadata, { ...server, issuer: "https://accounts.example" }, /issuer/],
	["missing PKCE", metadata, { ...server, code_challenge_methods_supported: undefined }, /S256/],
	["plain verifier", metadata, { ...server, code_challenge_methods_supported: ["plain"] }, /S256/],
	["insecure token URL", metadata, { ...server, token_endpoint: "http://accounts.example/login" }, /HTTPS/],
	["credentials", metadata, { ...server, registration_endpoint: "https://secret:token@example.com" }, /credentials/],
	["missing issuer", { ...metadata, authorization_servers: [] }, server, /authorization server/],
] as const)("rejects %s before it can be used to authenticate", async (_label, info, config, message) => {
	const { fetch } = responses(info, config);
	await expect(discoverMcpAuthorization(resource, { fetch })).rejects.toThrow(message);
});

it("respects cancellation and caps metadata, even when the body has no content length", async () => {
	const { fetch, requests } = responses(new Response(" ".repeat(1024 * 1024 + 1)));
	const signal = AbortSignal.abort();
	await expect(discoverMcpAuthorization(resource, { fetch, signal })).rejects.toThrow();
	expect(requests).toEqual([]);
	await expect(discoverMcpAuthorization(resource, { fetch })).rejects.toThrow(/too large/);
});

it("distinguishes malformed metadata from a service with no advertised browser login", async () => {
	for (const response of [new Response("{"), Response.json([])]) {
		await expect(discoverMcpAuthorization(resource, responses(response))).rejects.toThrow(
			/Invalid MCP sign-in settings/,
		);
	}
	const missing = responses(new Response(null, { status: 404 }), new Response(null, { status: 404 }));
	await expect(discoverMcpAuthorization(resource, missing)).rejects.toThrow(/Access token/);
	expect(missing.requests).toHaveLength(2);
});

it("rejects credentials in an MCP address before contacting the discovery service", async () => {
	let contacted = false;
	await expect(
		discoverMcpAuthorization("https://example.test/mcp?client-secret=private", {
			fetch: async () => {
				contacted = true;
				return new Response(null, { status: 404 });
			},
		}),
	).rejects.toThrow(/credentials/);
	expect(contacted).toBe(false);
});

it("stops discovery if the host cancels while checking metadata", async () => {
	const controller = new AbortController();
	const stop = new Error("Connect cancelled");
	const fetch = async () => {
		throw new Error("Unexpected network access");
	};
	await expect(
		discoverMcpAuthorization(resource, {
			fetch,
			signal: controller.signal,
			checkEndpoint: () => controller.abort(stop),
		}),
	).rejects.toBe(stop);
});

it("rejects unreadable metadata and stops before trying another issuer", async () => {
	for (const [response, expected] of [
		[new Response(null), /Missing/],
		[new Response(null, { status: 500 }), /could not provide/],
		[Response.json({}), /valid URL/],
		[Response.json({ resource: "https://issues.example/" }), /Missing authorization/],
	] as const) {
		const urls: string[] = [];
		await expect(
			discoverMcpAuthorization("https://issues.example/", {
				fetch: async (url) => {
					urls.push(String(url));
					return response;
				},
			}),
		).rejects.toThrow(expected);
		expect(urls).toHaveLength(1);
	}
});

it("reports the token endpoint methods without assuming every client has a password", async () => {
	const methods = ["private_key_jwt", "client_secret_basic"];
	const { fetch } = responses(metadata, { ...server, token_endpoint_auth_methods_supported: methods });
	expect((await discoverMcpAuthorization(resource, { fetch })).tokenEndpointAuthMethods).toEqual(methods);
	for (const value of ["basic", [], ["secret", 9]]) {
		const invalid = responses(metadata, { ...server, token_endpoint_auth_methods_supported: value });
		await expect(discoverMcpAuthorization(resource, invalid)).rejects.toThrow(/authentication methods/);
	}
});

it("releases a discovery response arriving after cancellation", async () => {
	const controller = new AbortController();
	const sent = Promise.withResolvers<void>();
	const delayed = Promise.withResolvers<Response>();
	const cancelled = vi.fn();
	const pending = discoverMcpAuthorization(resource, {
		signal: controller.signal,
		fetch: async () => {
			sent.resolve();
			return delayed.promise;
		},
	});
	await sent.promise;
	controller.abort();
	await expect(pending).rejects.toMatchObject({ name: "AbortError" });
	delayed.resolve(new Response(new ReadableStream({ cancel: cancelled })));
	await vi.waitFor(() => expect(cancelled).toHaveBeenCalledOnce());
});

it("keeps the previous issuer while it is still advertised and ignores a withdrawn preference", async () => {
	const other = "https://accounts.example/other";
	for (const preferredIssuer of [issuer, "https://retired.example"]) {
		const lookup = responses(
			{ ...metadata, authorization_servers: [other, issuer] },
			{ ...server, issuer: preferredIssuer === issuer ? issuer : other },
		);
		const result = await discoverMcpAuthorization(resource, { fetch: lookup.fetch, preferredIssuer });
		expect(result.issuer).toBe(preferredIssuer === issuer ? issuer : other);
		expect(lookup.requests.length).toBe(2);
		expect(lookup.requests[1]).toContain(preferredIssuer === issuer ? "/org" : "/other");
	}
});

it("ignores unterminated challenges and discovers an issuer at its root without requiring scopes", async () => {
	expect(mcpAuthorizationChallenge(new Headers({ "www-authenticate": 'Bearer scope="broken' }))).toBeUndefined();
	const root = "https://accounts.example";
	const http = responses({ resource, authorization_servers: [root] }, { ...server, issuer: root });
	vi.stubGlobal("fetch", http.fetch);
	try {
		const result = await discoverMcpAuthorization(resource);
		expect(result.issuer).toBe(root);
		expect(result).not.toHaveProperty("scope");
		expect(http.requests.at(-1)).toBe(`${root}/.well-known/oauth-authorization-server`);
	} finally {
		vi.unstubAllGlobals();
	}
});

it("preserves failures outside the metadata JSON syntax", async () => {
	const http = responses(metadata);
	const parse = vi.spyOn(JSON, "parse").mockImplementationOnce(() => {
		throw new RangeError("no memory");
	});
	try {
		await expect(discoverMcpAuthorization(resource, { fetch: http.fetch })).rejects.toThrow("no memory");
	} finally {
		parse.mockRestore();
	}
});
