import { isMcpLoopback, mcpSignInCode } from "./http-endpoint.ts";
import * as oauth from "oauth4webapi";
import {
	authorizationEndpoint,
	authorizationIssuer,
	readSignInText,
	checkSignInAddress,
	signInRequest,
	type McpAuthorization,
	type McpDiscoveryOptions,
} from "./authorization.ts";

type Network = Pick<McpDiscoveryOptions, "fetch" | "checkEndpoint" | "signal">;
type Registration = {
	readonly clientId: string;
	readonly secret?: string;
	/** Set when the registration specifies how to send a secret. Public clients omit both fields. */
	readonly authMethod?: "client_secret_basic" | "client_secret_post";
};
type Account = Registration &
	Pick<McpAuthorization, "issuer" | "resource" | "tokenEndpoint" | "scope"> & {
		readonly redirect: string;
	};

/** Store this entire object as a credential. Protect both access and refresh tokens. */
export type McpGrant = Account & {
	readonly access: string;
	readonly refresh?: string;
	/** Absolute expiry in milliseconds, when provided by the issuer. */
	readonly expires?: number;
};

/** The owner must explicitly grant access again. A temporary outage does not raise this error. */
export class McpSignInRequired extends Error {
	/** The issuer rejected the client itself. Do not reuse that dynamic registration. */
	get clientRejected(): boolean {
		return (
			(this.cause instanceof oauth.WWWAuthenticateChallengeError && this.cause.status === 401) ||
			(this.cause instanceof oauth.ResponseBodyError && this.cause.error === "invalid_client")
		);
	}
}

export type McpSignInOptions = Network & {
	readonly redirect: string;
	/** Pre-registered client, or a client metadata URL accepted by this issuer. */
	readonly client?: Registration;
	/** Display name to send if the server supports dynamic registration. */
	readonly clientName?: string;
	/** Pass only if the host has already generated a fresh, unpredictable state for this attempt. */
	readonly state?: string;
};
export interface McpSignIn {
	/** Open only this URL in the user's browser. Keep the completion function on the host. */
	readonly url: string;
	complete(query: URLSearchParams): Promise<McpGrant>;
}

function network(resource: URL, { signal, checkEndpoint, fetch: send = globalThis.fetch }: Network) {
	return {
		signal: () => (signal ? AbortSignal.any([AbortSignal.timeout(10_000), signal]) : AbortSignal.timeout(10_000)),
		[oauth.allowInsecureRequests]: resource.protocol === "http:",
		[oauth.customFetch]: async (
			url: string,
			{ body, ...init }: oauth.CustomFetchOptions<string, BodyInit | undefined>,
		) => {
			const target = authorizationEndpoint(url, resource);
			await checkSignInAddress(checkEndpoint, target, init.signal);
			const response = await signInRequest(send, url, { ...init, ...(body !== undefined && { body }) }, init.signal);
			if (!response.body) return response;
			return new Response(await readSignInText(response, init.signal), {
				status: response.status,
				headers: response.headers,
				statusText: response.statusText,
			});
		},
	};
}

async function register(server: McpAuthorization, options: McpSignInOptions, resource: URL): Promise<Registration> {
	if (options.client) {
		if (!options.client.clientId.trim()) throw new Error("Set the registered client ID.");
		const { clientId, secret, authMethod } = options.client;
		if (!secret) {
			if (authMethod) throw new Error("A client secret is required by this registration.");
			return { clientId };
		}
		const supported = server.tokenEndpointAuthMethods;
		const method =
			authMethod ??
			(!supported || supported.includes("client_secret_basic") ? "client_secret_basic" : "client_secret_post");
		if (supported && !supported.includes(method))
			throw new Error("This server does not support the registered client authentication method.");
		return { clientId, secret, authMethod: method };
	}
	if (!server.registrationEndpoint) throw new Error("This server needs a registered client ID.");
	const response = await oauth.dynamicClientRegistrationRequest(
		{ issuer: server.issuer, registration_endpoint: server.registrationEndpoint },
		{
			client_name: options.clientName ?? "tome",
			application_type: isMcpLoopback(new URL(options.redirect)) ? "native" : "web",
			redirect_uris: [options.redirect],
			grant_types: ["authorization_code", "refresh_token"],
			response_types: ["code"],
			token_endpoint_auth_method: "none",
		},
		network(resource, options),
	);
	const registered = await oauth.processDynamicClientRegistrationResponse(response);
	if (registered.token_endpoint_auth_method && registered.token_endpoint_auth_method !== "none")
		throw new Error("This MCP server did not register a public desktop client.");
	if (
		registered.redirect_uris !== undefined &&
		(!Array.isArray(registered.redirect_uris) || !registered.redirect_uris.includes(options.redirect))
	) {
		throw new Error("The server did not register this callback address.");
	}
	return { clientId: registered.client_id };
}

function grant(account: Account, token: oauth.TokenEndpointResponse, previousRefresh?: string): McpGrant {
	if (token.token_type.toLowerCase() !== "bearer") throw new Error("This app requires a bearer access token.");
	const refresh = token.refresh_token ?? previousRefresh;
	return {
		...account,
		access: token.access_token,
		...(refresh !== undefined && { refresh }),
		...(token.expires_in !== undefined && { expires: Date.now() + token.expires_in * 1000 }),
		...(token.scope !== undefined && { scope: token.scope }),
	};
}

function authenticate(client: Registration) {
	if (!client.secret) return oauth.None();
	// Stored registrations predating negotiation used form authentication.
	return client.authMethod === "client_secret_basic"
		? oauth.ClientSecretBasic(client.secret)
		: oauth.ClientSecretPost(client.secret);
}

/** Build a one-use browser authorization from validated discovery settings. The caller owns the callback route. */
export async function beginMcpSignIn(settings: McpAuthorization, options: McpSignInOptions): Promise<McpSignIn> {
	const { issuer, resource, tokenEndpoint, authorizationEndpoint: auth, issuerRequired, scope } = settings;
	const { redirect, state = oauth.generateRandomState(), signal } = options;
	signal?.throwIfAborted();
	if (!state.trim()) throw new Error("Missing sign-in state.");
	authorizationEndpoint(redirect, new URL(redirect));
	const address = authorizationEndpoint(resource, new URL(resource));
	authorizationIssuer(issuer, address);
	const token = authorizationEndpoint(tokenEndpoint, address);
	await checkSignInAddress(options.checkEndpoint, token, signal);
	const authorize = authorizationEndpoint(auth, address);
	await checkSignInAddress(options.checkEndpoint, authorize, signal);
	const client = await register(settings, options, address);
	const account: Account = { issuer, resource, tokenEndpoint, ...client, redirect, ...(scope && { scope }) };
	const verifier = oauth.generateRandomCodeVerifier();
	authorize.searchParams.delete("scope");
	for (const [key, value] of Object.entries({
		response_type: "code",
		client_id: client.clientId,
		redirect_uri: redirect,
		resource,
		...(scope && { scope }),
		state,
		code_challenge_method: "S256",
		code_challenge: await oauth.calculatePKCECodeChallenge(verifier),
	}))
		authorize.searchParams.set(key, value);
	let used = false;
	return {
		url: authorize.href,
		async complete(query) {
			if (used) throw new Error("This sign-in attempt was already used.");
			used = true;
			signal?.throwIfAborted();
			const server = {
				issuer,
				token_endpoint: tokenEndpoint,
				authorization_response_iss_parameter_supported: issuerRequired,
			};
			const identifier = { client_id: client.clientId };
			const params = oauth.validateAuthResponse(server, identifier, query, state);
			if (!mcpSignInCode(query)) throw new Error("Invalid sign-in code, state or issuer.");
			const response = await oauth.authorizationCodeGrantRequest(
				server,
				identifier,
				authenticate(client),
				params,
				redirect,
				verifier,
				{ ...network(address, options), additionalParameters: { resource } },
			);
			return grant(account, await oauth.processAuthorizationCodeResponse(server, identifier, response));
		},
	};
}

/** Rotate a stored grant. Save the returned credential atomically before releasing it to new callers. */
export async function refreshMcpGrant(previous: McpGrant, options: Network = {}): Promise<McpGrant> {
	const { access: _access, expires: _expires, refresh, ...account } = previous;
	if (!refresh) throw new McpSignInRequired("The app grant expired. Sign in again.");
	const { resource, issuer, tokenEndpoint } = account;
	const address = authorizationEndpoint(resource, new URL(resource));
	const server = { issuer, token_endpoint: tokenEndpoint };
	const client = { client_id: account.clientId };
	const response = await oauth.refreshTokenGrantRequest(server, client, authenticate(account), refresh, {
		...network(address, options),
		additionalParameters: { resource },
	});
	try {
		return grant(account, await oauth.processRefreshTokenResponse(server, client, response), refresh);
	} catch (error) {
		const refused = new McpSignInRequired("The service rejected this grant. Sign in again.", { cause: error });
		if (
			refused.clientRejected ||
			(error instanceof oauth.ResponseBodyError && ["invalid_grant", "unauthorized_client"].includes(error.error))
		)
			throw refused;
		throw error;
	}
}
