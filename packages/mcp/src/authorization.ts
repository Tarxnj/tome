import { isMcpLoopback, mcpEndpointProblem } from "./http-endpoint.ts";
import { cancelStream } from "@tome/ai/utils/abort";
import { raceWithAbort } from "@tome/spine/platform";
import { isRecord } from "@tome/spine/json";
import { MCP_PROTOCOL_VERSION } from "./mcp-messages.ts";

export interface McpAuthorizationChallenge {
	readonly resourceMetadata?: string;
	readonly scope?: string;
	readonly error?: string;
}

export interface McpAuthorization {
	readonly issuer: string;
	readonly authorizationEndpoint: string;
	readonly tokenEndpoint: string;
	readonly registrationEndpoint?: string;
	readonly tokenEndpointAuthMethods?: readonly string[];
	readonly issuerRequired: boolean;
	readonly supportsClientMetadata: boolean;
	readonly resource: string;
	readonly scope?: string;
}

export interface McpDiscoveryOptions {
	readonly challenge?: McpAuthorizationChallenge;
	/** Reuse this issuer when advertised. Check the returned issuer before supplying a registered client. */
	readonly preferredIssuer?: string;
	readonly fetch?: typeof globalThis.fetch;
	/** Apply host-specific network policy to each discovered address, including browser and token endpoints. */
	readonly checkEndpoint?: (url: URL) => void | Promise<void>;
	readonly signal?: AbortSignal;
}

// A comma can separate parameters or challenges, or be literal text inside a quoted value.
function* challenges(value: string) {
	let quoted = false;
	let start = 0;
	for (let i = 0; i < value.length; i++) {
		const ch = value[i];
		if (quoted && ch === "\\") i++;
		else if (ch === '"') quoted = !quoted;
		else if (!quoted && ch === ",") {
			yield value.slice(start, i).trim();
			start = i + 1;
		}
	}
	if (!quoted) yield value.slice(start).trim();
}

/** Extract sign-in hints without consuming the server response or returning unrelated credentials. */
export function mcpAuthorizationChallenge(headers: Headers): McpAuthorizationChallenge | undefined {
	const value = headers.get("www-authenticate");
	if (!value) return;
	let bearer = false;
	const result: { resourceMetadata?: string; scope?: string; error?: string } = {};
	for (const part of challenges(value)) {
		const scheme = /^([^\s=]+)(?:\s+(?=[^=\s])|$)/.exec(part);
		if (scheme) {
			if (bearer) break;
			bearer = scheme[1]?.toLowerCase() === "bearer";
		}
		if (!bearer) continue;
		const field = /^([a-z_]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s",]+))$/i.exec(
			part.slice(scheme?.[0].length ?? 0).trim(),
		);
		const key = field?.[1]?.toLowerCase();
		const parameter = field?.[2]?.replace(/\\(.)/g, "$1") ?? field?.[3];
		if (!parameter) continue;
		if (key === "resource_metadata") result.resourceMetadata = parameter;
		if (key === "scope" || key === "error") result[key] = parameter;
	}
	return bearer ? result : undefined;
}

export function authorizationEndpoint(value: unknown, resource: URL): URL {
	const url = typeof value === "string" ? URL.parse(value) : null;
	if (!url || mcpEndpointProblem(url, false))
		throw new Error("MCP sign-in needs a valid URL without credentials or a fragment.");
	const local = url.origin === resource.origin && isMcpLoopback(url);
	if (url.protocol !== "https:" && !(local && url.protocol === "http:"))
		throw new Error("MCP sign-in requires HTTPS or the selected local server.");
	return url;
}

export function authorizationIssuer(issuer: string, resource: URL) {
	const url = authorizationEndpoint(issuer, resource);
	if (url.search) throw new Error("Invalid authorization server issuer.");
	return url;
}

export async function checkSignInAddress(policy: McpDiscoveryOptions["checkEndpoint"], url: URL, signal?: AbortSignal) {
	signal?.throwIfAborted();
	if (policy) await raceWithAbort(Promise.resolve(policy(new URL(url))), signal);
	signal?.throwIfAborted();
}

export function signInRequest(request: typeof globalThis.fetch, url: string, init: RequestInit, signal?: AbortSignal) {
	signal?.throwIfAborted();
	const pending = request(url, { ...init, credentials: "omit", redirect: "error", ...(signal && { signal }) }).then(
		(response) => {
			if (signal?.aborted) cancelStream(response.body);
			return response;
		},
	);
	return raceWithAbort(pending, signal);
}

export async function readSignInText(response: Response, signal?: AbortSignal) {
	const reader = response.body?.getReader();
	if (!reader) throw new Error("Missing MCP sign-in settings.");
	const decoder = new TextDecoder("utf-8", { fatal: true });
	let text = "";
	let length = 0;
	try {
		while (true) {
			signal?.throwIfAborted();
			const part = await raceWithAbort(reader.read(), signal);
			if (part.done) break;
			length += part.value.byteLength;
			if (length > 1_048_576) throw new Error("The MCP sign-in response is too large.");
			text += decoder.decode(part.value, { stream: true });
		}
		return text + decoder.decode();
	} catch (error) {
		cancelStream(reader);
		throw error;
	} finally {
		reader.releaseLock();
	}
}
async function metadata(response: Response, signal: AbortSignal): Promise<Record<string, unknown>> {
	const text = await readSignInText(response, signal);
	try {
		const data: unknown = JSON.parse(text);
		if (isRecord(data)) return data;
	} catch (error) {
		if (!(error instanceof SyntaxError)) throw error;
	}
	throw new Error("Invalid MCP sign-in settings.");
}

/** Discover a protected HTTP resource and its authorization server. No client credentials are sent. */
export async function discoverMcpAuthorization(
	address: string | URL,
	options: McpDiscoveryOptions = {},
): Promise<McpAuthorization> {
	const resource = authorizationEndpoint(String(address), new URL(address));
	const { challenge, checkEndpoint } = options;
	const deadline = AbortSignal.timeout(10_000);
	const signal = options.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
	const request = options.fetch ?? globalThis.fetch;
	async function check(value: unknown) {
		const url = authorizationEndpoint(value, resource);
		await checkSignInAddress(checkEndpoint, url, signal);
		return url.href;
	}
	async function find(urls: string[]) {
		for (const url of new Set(urls)) {
			const response = await signInRequest(
				request,
				await check(url),
				{
					headers: { accept: "application/json", "mcp-protocol-version": MCP_PROTOCOL_VERSION },
				},
				signal,
			);
			if (response.ok) return metadata(response, signal);
			cancelStream(response.body);
			if (response.status !== 404) throw new Error("The MCP server could not provide its sign-in settings.");
		}
		throw new Error("This server does not advertise MCP browser sign-in. Choose Access token if it requires one.");
	}
	const prefix = `${resource.origin}/.well-known/oauth-protected-resource`;
	const info = await find(
		challenge?.resourceMetadata
			? [challenge.resourceMetadata]
			: [prefix + (resource.pathname === "/" ? "" : resource.pathname), prefix],
	);
	const audience = authorizationEndpoint(info.resource, resource);
	if (
		audience.origin !== resource.origin ||
		(audience.href !== resource.href &&
			(audience.search || !resource.pathname.startsWith(`${audience.pathname.replace(/\/$/, "")}/`)))
	)
		throw new Error("The sign-in settings describe a different MCP resource.");
	const issuers: unknown[] = Array.isArray(info.authorization_servers) ? info.authorization_servers : [];
	const issuer =
		options.preferredIssuer && issuers.includes(options.preferredIssuer) ? options.preferredIssuer : issuers[0];
	if (typeof issuer !== "string") throw new Error("Missing authorization server.");
	const url = authorizationIssuer(issuer, resource);
	const path = url.pathname === "/" ? "" : url.pathname;
	const openid = "/.well-known/openid-configuration";
	const server = await find([
		`${url.origin}/.well-known/oauth-authorization-server${path}`,
		url.origin + openid + path,
		url.origin + path.replace(/\/$/, "") + openid,
	]);
	if (server.issuer !== issuer)
		throw new Error("The authorization server issuer does not match the sign-in settings.");
	if (
		!server.authorization_endpoint ||
		!server.token_endpoint ||
		!Array.isArray(server.code_challenge_methods_supported) ||
		!server.code_challenge_methods_supported.includes("S256")
	)
		throw new Error("This MCP server does not advertise compatible browser sign-in with PKCE S256.");
	const methods = server.token_endpoint_auth_methods_supported;
	if (
		methods !== undefined &&
		(!Array.isArray(methods) ||
			methods.length === 0 ||
			!methods.every((method) => typeof method === "string" && method.length > 0))
	)
		throw new Error("Invalid token endpoint authentication methods.");
	const scope =
		challenge?.scope ??
		(Array.isArray(info.scopes_supported) && info.scopes_supported.every((s) => typeof s === "string")
			? info.scopes_supported.join(" ")
			: undefined);
	return {
		issuer,
		resource: String(info.resource),
		authorizationEndpoint: await check(server.authorization_endpoint),
		tokenEndpoint: await check(server.token_endpoint),
		...(server.registration_endpoint !== undefined && {
			registrationEndpoint: await check(server.registration_endpoint),
		}),
		...(methods && { tokenEndpointAuthMethods: methods }),
		issuerRequired: server.authorization_response_iss_parameter_supported === true,
		supportsClientMetadata: server.client_id_metadata_document_supported === true,
		...(scope && { scope }),
	};
}
