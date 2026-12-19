import { tokenSchema } from "./token-schema.ts";
import { Value } from "typebox/value";
import { getProviderEnvValue } from "../../utils/provider-env.ts";
import type { OAuthAuth, OAuthCredential, ProviderAuthInteraction } from "../auth-provider.ts";
import { manualCode, startOAuthCallbackServer, waitForCallbackOrManualInput } from "./callback-server.ts";
import { generatePKCE } from "./pkce.ts";
const clientId = "9d1c250a-e61b-44d9-88ed-5944d1962f5e",
	tokenUrl = "https://platform.claude.com/v1/oauth/token";
const callbackHost = getProviderEnvValue("TOME_OAUTH_CALLBACK_HOST") || "127.0.0.1";
const preferredRedirect = "http://localhost:53692/callback",
	copyRedirect = "https://platform.claude.com/oauth/code/callback";
function details(error: unknown, seen = new Set<unknown>()): string {
	if (!(error instanceof Error)) {
		try {
			return String(error);
		} catch {
			return Object.prototype.toString.call(error);
		}
	}
	if (seen.has(error)) return "[Circular]";
	seen.add(error);
	return [
		`${error.name}: ${error.message}`,
		...("code" in error && error.code ? [`code=${error.code}`] : []),
		...("errno" in error && error.errno !== undefined ? [`errno=${String(error.errno)}`] : []),
		...(error.cause !== undefined ? [`cause=${details(error.cause, seen)}`] : []),
		...(error.stack ? [`stack=${error.stack}`] : []),
	].join("; ");
}
async function tokenRequest(
	body: Record<string, string>,
	signal: AbortSignal,
	redirectUri?: string,
): Promise<OAuthCredential> {
	let text: string;
	try {
		const response = await fetch(tokenUrl, {
			method: "POST",
			headers: { "Content-Type": "application/json", Accept: "application/json" },
			body: JSON.stringify({ ...body, client_id: clientId }),
			signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
		});
		text = await response.text();
		if (!response.ok)
			throw new Error(`HTTP request failed. status=${response.status}; url=${tokenUrl}; body=${text}`);
	} catch (error) {
		throw new Error(
			redirectUri
				? `Token exchange request failed. url=${tokenUrl}; redirect_uri=${redirectUri}; response_type=authorization_code; details=${details(error)}`
				: `Anthropic token refresh request failed. url=${tokenUrl}; details=${details(error)}`,
		);
	}
	let data: unknown;
	try {
		data = JSON.parse(text);
	} catch {
		throw new Error(`${redirectUri ? "Token exchange" : "Anthropic token refresh"} returned invalid JSON`);
	}
	if (!Value.Check(tokenSchema, data))
		throw new Error(`${redirectUri ? "Token exchange" : "Anthropic token refresh"} returned invalid token fields`);
	const expires = Date.now() + data.expires_in * 1000 - 300000;
	if (!Number.isFinite(expires))
		throw new Error(`${redirectUri ? "Token exchange" : "Anthropic token refresh"} returned invalid token expiry`);
	return {
		type: "oauth",
		access: data.access_token,
		refresh: data.refresh_token,
		expires,
	};
}
async function login(interaction: ProviderAuthInteraction, copy: boolean): Promise<OAuthCredential> {
	const { verifier, challenge } = await generatePKCE();
	let redirect = copy ? copyRedirect : preferredRedirect;
	const exchange = (code: string) => {
		interaction.notify({ type: "progress", message: "Exchanging authorization code for tokens..." });
		return tokenRequest(
			{ grant_type: "authorization_code", code, state: verifier, redirect_uri: redirect, code_verifier: verifier },
			interaction.signal,
			redirect,
		);
	};
	const openCallback = (port: number) =>
		startOAuthCallbackServer({
			providerName: "Anthropic",
			host: callbackHost,
			port,
			path: "/callback",
			redirectHost: "localhost",
			state: verifier,
			complete: exchange,
			signal: interaction.signal,
		});
	const callback = copy
		? undefined
		: await openCallback(53692)
				.catch(() => openCallback(0))
				.catch(() => undefined);
	if (callback) redirect = callback.redirectUri;
	try {
		const query = new URLSearchParams({
			code: "true",
			client_id: clientId,
			response_type: "code",
			redirect_uri: redirect,
			scope: "org:create_api_key user:profile user:inference user:sessions:claude_code user:mcp_servers user:file_upload",
			code_challenge: challenge,
			code_challenge_method: "S256",
			state: verifier,
		});
		interaction.notify({
			type: "auth_url",
			url: `https://claude.ai/oauth/authorize?${query}`,
			instructions: copy
				? "Complete login in your browser, then copy the code Anthropic shows and paste it here."
				: "Complete login in your browser. If the browser is on another machine, paste the final redirect URL here.",
		});
		let input: string;
		if (copy) {
			input = await interaction.prompt({
				type: "manual_code",
				message: "Paste the code Anthropic shows after you sign in:",
				placeholder: "code#state",
				signal: interaction.signal,
			});
		} else {
			const result = await waitForCallbackOrManualInput(interaction, callback, {
				message: "Complete login in your browser, or paste the authorization code / redirect URL here:",
				placeholder: redirect,
			});
			if (result.type === "callback") return result.value;
			input = result.input;
		}
		const { code, state } = manualCode(input);
		if (!code) throw new Error("Missing authorization code");
		if (state !== undefined && state !== verifier) throw new Error("OAuth state mismatch");
		return await exchange(code);
	} finally {
		callback?.close();
	}
}
export const anthropicOAuth: OAuthAuth = {
	name: "Anthropic (Claude Pro/Max)",
	isSubscription: true,
	async login(interaction) {
		const selected = await interaction.prompt({
			type: "select",
			message: "Select Anthropic login method:",
			options: [
				{ id: "browser", label: "Browser login (default)" },
				{ id: "copy_code", label: "Copy code login (headless)" },
			],
		});
		if (selected !== "browser" && selected !== "copy_code")
			throw new Error(`Unknown Anthropic login method: ${selected}`);
		return login(interaction, selected === "copy_code");
	},
	refresh: (credential, signal) =>
		tokenRequest({ grant_type: "refresh_token", refresh_token: credential.refresh }, signal),
	async toAuth(credential) {
		return { apiKey: credential.access };
	},
};
