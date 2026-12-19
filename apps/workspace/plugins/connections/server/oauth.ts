import { readSchema } from "@tome/shared";
import * as oauth from "oauth4webapi";
import { Type, type Static } from "typebox";
import type { TomeDb } from "../../../src/storage/database.js";
import { SignInAttempts } from "../../providers/server/sign-in-attempts.js";
import type { SecretBox } from "../../../src/security.js";

const resourceMetadata = Type.Object({
	resource: Type.String({ format: "tome-url" }),
	authorization_servers: Type.Array(Type.String({ format: "tome-url" }), { minItems: 1 }),
});
export const accountSchema = Type.Object({
	issuer: Type.String(),
	tokenEndpoint: Type.String(),
	clientId: Type.String(),
	resource: Type.String(),
	access: Type.String(),
	refresh: Type.Optional(Type.String()),
	expires: Type.Optional(Type.Number()),
	secret: Type.Optional(Type.String()),
	redirect: Type.String(),
});
type Account = Static<typeof accountSchema>;
type ClientRegistration = Omit<Account, "access" | "refresh" | "expires">;
type AuthorizationFlow = {
	id: string;
	old: string;
	registration: ClientRegistration;
	verifier: string;
	authorize: URL;
	challenge: string;
};

function endpoint(value: string, resource: URL): URL {
	const url = new URL(value);
	const local = url.origin === resource.origin && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
	if ((url.protocol !== "https:" && !(local && url.protocol === "http:")) || url.username || url.password || url.hash)
		throw new Error("MCP sign-in requires HTTPS or the selected local server.");
	return url;
}

function requests(resource: URL) {
	return {
		signal: () => AbortSignal.timeout(10000),
		[oauth.allowInsecureRequests]: resource.protocol === "http:",
		[oauth.customFetch]: (url: string, { body, ...init }: oauth.CustomFetchOptions<string, BodyInit | undefined>) =>
			fetch(endpoint(url, resource), { ...init, ...(body !== undefined && { body }), redirect: "error" }),
	};
}

async function discover(resource: URL) {
	const path = "/.well-known/oauth-protected-resource";
	const urls = new Set([
		resource.origin + path + (resource.pathname === "/" ? "" : resource.pathname),
		resource.origin + path,
	]);
	for (const url of urls) {
		const response = await fetch(url, {
			redirect: "error",
			signal: AbortSignal.timeout(10000),
			headers: { accept: "application/json" },
		});
		if (response.status === 404) continue;
		if (!response.ok) throw new Error("The MCP server could not provide its sign-in settings.");
		const data = readSchema(resourceMetadata, await response.json());
		const audience = endpoint(data.resource, resource);
		if (
			audience.origin !== resource.origin ||
			(audience.href !== resource.href && !resource.href.startsWith(`${audience.href.replace(/\/$/, "")}/`))
		)
			throw new Error("The sign-in settings describe a different MCP resource.");
		const [serverUrl] = data.authorization_servers;
		if (!serverUrl) throw new Error("Missing authorization server.");
		const issuer = endpoint(serverUrl, resource);
		const server = await oauth.processDiscoveryResponse(
			issuer,
			await oauth.discoveryRequest(issuer, { ...requests(resource), algorithm: "oauth2" }),
		);
		if (
			!server.authorization_endpoint ||
			!server.token_endpoint ||
			(server.code_challenge_methods_supported && !server.code_challenge_methods_supported.includes("S256"))
		)
			throw new Error("This MCP server does not advertise a compatible browser sign-in.");
		return {
			server,
			authorize: endpoint(server.authorization_endpoint, resource),
			token: endpoint(server.token_endpoint, resource),
			audience: audience.href,
		};
	}
	throw new Error("This server does not advertise MCP browser sign-in. Use its access token instead.");
}

export class AppSignInRequired extends Error {}

export class McpOAuth {
	readonly #pending = new SignInAttempts<AuthorizationFlow>();
	readonly #refresh = new Map<string, Promise<string>>();
	constructor(
		private readonly db: TomeDb,
		private readonly secrets: SecretBox,
	) {}

	async #read(id: string) {
		const row = (await this.db.listMcpServersRaw()).find((r) => r.id === id);
		if (!row?.enabled || row.transport !== "http" || !row.url || !row.envEnc)
			throw new Error("Enable this MCP app first.");
		const data = readSchema(
			Type.Object({ remoteOAuth: Type.Union([accountSchema, Type.Null()]) }),
			JSON.parse(this.secrets.decrypt(row.envEnc)),
		);
		return { url: endpoint(row.url, new URL(row.url)), old: row.envEnc, account: data.remoteOAuth };
	}
	async #prepare(id: string, redirect: string) {
		const { url, account, old } = await this.#read(id);
		const { server, authorize, token, audience } = await discover(url);
		let clientId: string;
		let secret: string | undefined;
		if (url.href === "https://api.githubcopilot.com/mcp/") {
			if (
				server.issuer !== "https://github.com/login/oauth" ||
				authorize.href !== "https://github.com/login/oauth/authorize" ||
				token.href !== "https://github.com/login/oauth/access_token"
			)
				throw new Error("GitHub sign-in metadata changed.");
			clientId = process.env.TOME_GITHUB_CLIENT_ID ?? "";
			secret = process.env.TOME_GITHUB_CLIENT_SECRET;
			if (!clientId)
				throw new Error("Set TOME_GITHUB_CLIENT_ID for your registered GitHub app, or choose Access token.");
		} else if (
			account &&
			account.issuer === server.issuer &&
			account.redirect === redirect &&
			account.tokenEndpoint === token.href
		) {
			clientId = account.clientId;
			secret = account.secret;
		} else {
			if (!server.registration_endpoint)
				throw new Error("This server needs a registered client. Use its access token.");
			const registration = await oauth.dynamicClientRegistrationRequest(
				server,
				{
					client_name: "Agent",
					redirect_uris: [redirect],
					grant_types: ["authorization_code", "refresh_token"],
					response_types: ["code"],
					token_endpoint_auth_method: "none",
				},
				requests(url),
			);
			const client = await oauth.processDynamicClientRegistrationResponse(registration);
			clientId = client.client_id;
			if (client.token_endpoint_auth_method && client.token_endpoint_auth_method !== "none")
				throw new Error("This MCP server did not register a public desktop client.");
		}
		const verifier = oauth.generateRandomCodeVerifier();
		return {
			id,
			old,
			verifier,
			authorize,
			challenge: await oauth.calculatePKCECodeChallenge(verifier),
			registration: {
				issuer: server.issuer,
				resource: audience,
				tokenEndpoint: token.href,
				clientId,
				...(secret !== undefined && { secret }),
				redirect,
			},
		};
	}
	async begin(id: string, redirect: string) {
		const { state, details } = await this.#pending.start(id, () => this.#prepare(id, redirect));
		const { authorize, registration } = details;
		for (const [key, value] of Object.entries({
			response_type: "code",
			client_id: registration.clientId,
			redirect_uri: redirect,
			resource: registration.resource,
			state,
			code_challenge_method: "S256",
			code_challenge: details.challenge,
		}))
			authorize.searchParams.set(key, value);
		return authorize.href;
	}
	async #store(
		id: string,
		old: string,
		reg: ClientRegistration,
		token: oauth.TokenEndpointResponse,
		previousRefresh?: string,
	) {
		if (token.token_type.toLowerCase() !== "bearer") throw new Error("This app requires a bearer access token.");
		const refresh = token.refresh_token ?? previousRefresh;
		const account: Account = {
			...reg,
			access: token.access_token,
			...(refresh !== undefined && { refresh }),
			...(token.expires_in !== undefined && { expires: Date.now() + token.expires_in * 1000 }),
		};
		const updated = await this.db.sqlite.runCounted(
			"UPDATE tome_app_mcp_servers SET env_enc=? WHERE id=? AND enabled=1 AND env_enc=?",
			this.secrets.encrypt(JSON.stringify({ remoteOAuth: account })),
			id,
			old,
		);
		if (!updated) throw new Error("The connection changed. Start sign-in again.");
		return account.access;
	}
	async finish(query: URLSearchParams) {
		const state = query.get("state") ?? "";
		const { flow, token } = await this.#pending.redeem(state, async (flow) => {
			const { registration: r } = flow;
			const { old } = await this.#read(flow.id);
			if (old !== flow.old) throw new Error("The connection changed during sign-in.");
			const server = { issuer: r.issuer, token_endpoint: r.tokenEndpoint };
			const client = { client_id: r.clientId };
			const params = oauth.validateAuthResponse(server, client, query, state);
			const response = await oauth.authorizationCodeGrantRequest(
				server,
				client,
				r.secret ? oauth.ClientSecretPost(r.secret) : oauth.None(),
				params,
				r.redirect,
				flow.verifier,
				{ ...requests(new URL(r.resource)), additionalParameters: { resource: r.resource } },
			);
			return { flow, token: await oauth.processAuthorizationCodeResponse(server, client, response) };
		});
		await this.#store(flow.id, flow.old, flow.registration, token);
		return flow.id;
	}
	token(id: string): Promise<string> {
		let active = this.#refresh.get(id);
		if (!active) {
			active = this.#token(id).finally(() => this.#refresh.delete(id));
			this.#refresh.set(id, active);
		}
		return active;
	}
	async #token(id: string) {
		const { account: r, old, url } = await this.#read(id);
		if (!r) throw new Error("Sign in to this app.");
		if (r.expires === undefined || r.expires > Date.now() + 30000) return r.access;
		if (!r.refresh) throw new AppSignInRequired("The app grant expired. Sign in again from Apps.");
		const server = { issuer: r.issuer, token_endpoint: r.tokenEndpoint };
		const client = { client_id: r.clientId };
		const response = await oauth.refreshTokenGrantRequest(
			server,
			client,
			r.secret ? oauth.ClientSecretPost(r.secret) : oauth.None(),
			r.refresh,
			{ ...requests(url), additionalParameters: { resource: r.resource } },
		);
		try {
			const tokens = await oauth.processRefreshTokenResponse(server, client, response);
			return this.#store(id, old, r, tokens, r.refresh);
		} catch (error) {
			if (
				error instanceof oauth.ResponseBodyError &&
				["invalid_grant", "invalid_client", "unauthorized_client"].includes(error.error)
			)
				throw new AppSignInRequired("The service rejected this grant. Sign in again from Apps.", { cause: error });
			throw error;
		}
	}
	cancel(id: string) {
		this.#pending.cancel(id);
	}
}
