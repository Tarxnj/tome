import * as oauth from "oauth4webapi";
import type { OAuthAuth, OAuthCredential } from "../auth-provider.ts";
import { startOAuthCallbackServer, waitForCallbackOrManualInput } from "./callback-server.ts";
import { generatePKCE } from "./pkce.ts";

export interface GoogleAiUltraClient {
	clientId: string;
	clientSecret: string;
}

const server = {
	issuer: "https://accounts.google.com",
	authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
	token_endpoint: "https://oauth2.googleapis.com/token",
	jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
};
const quotaScope = "https://www.googleapis.com/auth/generative-language.peruserquota";

async function exchangeToken<T>(
	client: oauth.Client,
	pair: CryptoKeyPair,
	exchange: (proof: oauth.DPoPHandle) => Promise<T>,
): Promise<T> {
	let skew = 0;
	let corrected = false;
	let answeredNonce = false;
	const proof = oauth.DPoP(client, pair, {
		[oauth.modifyAssertion]: (_header, payload) => {
			if (corrected) payload.iat = Math.floor(Date.now() / 1000) + skew;
		},
	});
	for (;;) {
		try {
			return await exchange(proof);
		} catch (error) {
			if (!answeredNonce && oauth.isDPoPNonceError(error)) {
				answeredNonce = true;
				continue;
			}
			if (corrected || !(error instanceof oauth.ResponseBodyError) || error.error !== "invalid_dpop_proof")
				throw error;
			const time = Date.parse(error.response.headers.get("date") ?? "");
			if (!Number.isFinite(time)) throw error;
			skew = Math.floor(time / 1000) - Math.floor(Date.now() / 1000);
			corrected = true;
		}
	}
}

function save(tokens: oauth.TokenEndpointResponse, privateKey: JsonWebKey, refresh?: string): OAuthCredential {
	const refreshToken = tokens.refresh_token ?? refresh;
	if (!refreshToken) throw new Error("Google did not issue an offline refresh token");
	return {
		type: "oauth",
		access: tokens.access_token,
		refresh: refreshToken,
		expires: Date.now() + (tokens.expires_in ?? 3600) * 1000,
		privateKey,
	};
}

export function googlePlanAuth(config: GoogleAiUltraClient): OAuthAuth {
	const client: oauth.Client = { client_id: config.clientId };
	const authenticate = oauth.ClientSecretPost(config.clientSecret);
	return {
		name: "Google AI Ultra",
		isSubscription: true,
		async login(interaction) {
			const { verifier, challenge } = await generatePKCE();
			const state = oauth.generateRandomState();
			const nonce = oauth.generateRandomNonce();
			const pair = await oauth.generateKeyPair("ES256", { extractable: true });
			async function exchange(code: string): Promise<OAuthCredential> {
				const params = oauth.validateAuthResponse(server, client, new URLSearchParams({ code, state }), state);
				const tokens = await exchangeToken(client, pair, async (DPoP) => {
					const response = await oauth.authorizationCodeGrantRequest(
						server,
						client,
						authenticate,
						params,
						callback.redirectUri,
						verifier,
						{ DPoP, signal: interaction.signal },
					);
					const result = await oauth.processAuthorizationCodeResponse(server, client, response, {
						expectedNonce: nonce,
						requireIdToken: true,
					});
					await oauth.validateApplicationLevelSignature(server, response, { signal: interaction.signal });
					return result;
				});
				if (!tokens.scope?.split(" ").includes(quotaScope))
					throw new Error("The account did not grant access to its Google AI Ultra quota");
				return save(tokens, await crypto.subtle.exportKey("jwk", pair.privateKey));
			}
			const callback = await startOAuthCallbackServer<OAuthCredential>({
				providerName: "Google AI Ultra",
				host: "127.0.0.1",
				port: 0,
				path: "/oauth2callback",
				state,
				signal: interaction.signal,
				timeoutMs: 600_000,
				complete: exchange,
			});
			try {
				const authorize = new URL(server.authorization_endpoint);
				authorize.search = new URLSearchParams({
					client_id: client.client_id,
					redirect_uri: callback.redirectUri,
					response_type: "code",
					scope: `openid email profile ${quotaScope}`,
					state,
					nonce,
					code_challenge: challenge,
					code_challenge_method: "S256",
					access_type: "offline",
					prompt: "consent",
				}).toString();
				interaction.notify({ type: "auth_url", url: authorize.href });
				interaction.notify({
					type: "info",
					message: "Google’s unpaid-services terms apply to plan requests.",
					links: [
						{ url: "https://ai.google.dev/gemini-api/terms#unpaid-services", label: "Google service terms" },
					],
				});
				const result = await waitForCallbackOrManualInput(interaction, callback, {
					message: "Paste the complete browser redirect URL if you signed in on another machine.",
					placeholder: callback.redirectUri,
				});
				if (result.type === "callback") return result.value;
				const redirect = new URL(result.input.trim());
				const expected = new URL(callback.redirectUri);
				if (redirect.origin !== expected.origin || redirect.pathname !== expected.pathname)
					throw new Error("Unexpected Google AI Ultra callback address");
				const response = oauth.validateAuthResponse(server, client, redirect, state);
				const code = response.get("code");
				if (!code) throw new Error("Google AI Ultra did not return an authorization code");
				return exchange(code);
			} finally {
				callback.close();
			}
		},
		async refresh(credential, signal) {
			const stored = credential.privateKey as JsonWebKey | undefined;
			if (stored?.kty !== "EC" || stored.crv !== "P-256" || !stored.x || !stored.y || !stored.d)
				throw new Error("Google AI Ultra sign-in must be renewed");
			const algorithm = { name: "ECDSA", namedCurve: "P-256" };
			const [privateKey, publicKey] = await Promise.all([
				crypto.subtle.importKey("jwk", stored, algorithm, false, ["sign"]),
				crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: stored.x, y: stored.y }, algorithm, true, [
					"verify",
				]),
			]);
			const tokens = await exchangeToken(client, { privateKey, publicKey }, async (DPoP) => {
				const response = await oauth.refreshTokenGrantRequest(server, client, authenticate, credential.refresh, {
					DPoP,
					signal,
				});
				return oauth.processRefreshTokenResponse(server, client, response);
			});
			return save(tokens, stored, credential.refresh);
		},
		async toAuth(credential) {
			return { headers: { Authorization: `Bearer ${credential.access}` } };
		},
	};
}
