import assert from "node:assert/strict";
import { SignInAttempts } from "@tome/spine/auth/node";
import { readMcpFile } from "@tome/mcp/config";
import { discoverMcpAuthorization } from "@tome/mcp/client";
import { beginMcpSignIn, refreshMcpGrant, type McpSignIn } from "@tome/mcp/oauth";

// Replace the simulated endpoints with your application's network policy and an actual callback route.
const [entry] = readMcpFile(
	JSON.stringify({
		mcpServers: { Docs: { url: "https://docs.example/mcp", oauth: { clientId: "registered-desktop" } } },
	}),
);
assert.ok(entry && !("error" in entry) && entry.transport === "http" && entry.auth.method === "browser");
const service = entry.url;
const clientId = entry.auth.clientId;
assert.ok(clientId);
const redirect = "http://127.0.0.1:4188/callback";
const issuer = "https://accounts.example";
const network: { fetch: typeof fetch } = {
	async fetch(url, request) {
		const path = new URL(String(url)).pathname;
		if (path === "/.well-known/oauth-protected-resource/mcp")
			return Response.json({ resource: service, authorization_servers: [issuer] });
		if (path === "/.well-known/oauth-authorization-server")
			return Response.json({
				issuer,
				authorization_endpoint: `${issuer}/login`,
				token_endpoint: `${issuer}/token`,
				code_challenge_methods_supported: ["S256"],
			});
		assert.equal(path, "/token");
		const params = new URLSearchParams(String(request?.body));
		assert.equal(params.get("resource"), service);
		return Response.json({
			token_type: "Bearer",
			access_token: params.get("grant_type") === "refresh_token" ? "renewed" : "initial",
			refresh_token: "example-only",
		});
	},
};
const attempts = new SignInAttempts<McpSignIn>();
const { details } = await attempts.start("docs", async (state, signal) => {
	const resource = await discoverMcpAuthorization(service, { ...network, signal });
	return beginMcpSignIn(resource, {
		...network,
		redirect,
		state,
		signal,
		client: { clientId },
	});
});

// Send only details.url to the browser. Simulate the authorization server sending a callback.
const state = new URL(details.url).searchParams.get("state");
assert.ok(state);
const callback = new URLSearchParams({ state, code: "local-test" });
const grant = await attempts.redeem(state, (pending) => pending.complete(callback));
const renewed = await refreshMcpGrant(grant, network);
assert.equal(renewed.access, "renewed");
await assert.rejects(attempts.redeem(state, (pending) => pending.complete(callback)));
attempts.close();
console.log("Sign-in succeeded. Renewed once and refused a repeated callback.");
