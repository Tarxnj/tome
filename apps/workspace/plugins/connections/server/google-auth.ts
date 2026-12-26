import { raceWithAbort } from "@tome/spine/platform";
import { isRecord } from "@tome/spine/json";
import { McpSignInRequired } from "@tome/mcp/oauth";
import { GrantRefresh } from "./app-grants.js";
import { SignInAttempts } from "@tome/spine/auth/node";
import { Type } from "typebox";
import {
	AppRegistrationSchema,
	type AppRegistration,
	GMAIL_COMPOSE_SCOPE,
	GMAIL_READ_SCOPE,
	googleAppScope,
	mcpSignInCode,
	readSchema,
} from "@tome/shared";
import { CodeChallengeMethod, type Credentials, OAuth2Client } from "google-auth-library";
import type { TomeDb } from "../../../src/storage/database.js";
import type { SecretBox } from "../../../src/security.js";
import { replaceMcpCredentials } from "./connection-store.js";

const nullableToken = Type.Optional(Type.Union([Type.String(), Type.Null()]));
export const googleSettings = Type.Object({
	registration: Type.Optional(AppRegistrationSchema),
	google: Type.Optional(
		Type.Object(
			{
				access_token: nullableToken,
				refresh_token: nullableToken,
				expiry_date: Type.Optional(Type.Union([Type.Number(), Type.Null()])),
				id_token: nullableToken,
				token_type: nullableToken,
				scope: Type.Optional(Type.String()),
			},
			{ additionalProperties: true },
		),
	),
	gmailCompose: Type.Optional(Type.Boolean()),
});

type GoogleAccount = { encrypted: string; gmailCompose: boolean; registration: AppRegistration | undefined };
type PendingGoogleSignIn = GoogleAccount & {
	id: string;
	client: OAuth2Client;
	verifier: string;
	challenge: string;
	scopes: string[];
};

export class GoogleWorkspaceAuth {
	readonly #pending = new SignInAttempts<PendingGoogleSignIn>();
	readonly #refresh = new GrantRefresh();
	constructor(
		private readonly db: TomeDb,
		private readonly secrets: SecretBox,
	) {}

	async #account(id: string) {
		const app = await this.db.getMcpServer(id);
		const scope = app && googleAppScope(app.url);
		if (!app?.enabled || !app.envEnc || !scope) throw new Error("Enable a Google Workspace connection first.");
		const stored = readSchema(googleSettings, JSON.parse(this.secrets.decrypt(app.envEnc)));
		if (!stored.google) throw new Error("This app uses its own bearer token.");
		const gmailCompose = stored.gmailCompose === true && scope === GMAIL_READ_SCOPE;
		return {
			scopes: gmailCompose ? [scope, GMAIL_COMPOSE_SCOPE] : [scope],
			gmailCompose,
			registration: stored.registration,
			credentials: stored.google,
			encrypted: app.envEnc,
		};
	}
	#client(registration: AppRegistration | undefined, redirect?: string, signal?: AbortSignal) {
		const id = registration?.clientId ?? process.env.TOME_GOOGLE_CLIENT_ID;
		if (!id) throw new Error("Enter your registered client for Google in Apps, then sign in.");
		const secret = registration ? registration.clientSecret : process.env.TOME_GOOGLE_CLIENT_SECRET;
		return new OAuth2Client({
			clientId: id,
			transporterOptions: { timeout: 10_000, ...(signal && { signal }) },
			...(secret && { clientSecret: secret }),
			...(redirect !== undefined && { redirectUri: redirect }),
		});
	}
	async begin(id: string, redirect: string) {
		const { state, details } = await this.#pending.start(id, async (_, signal) => {
			const { scopes, encrypted, gmailCompose, registration } = await this.#account(id);
			const client = this.#client(registration, redirect, signal);
			const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();
			if (!codeChallenge) throw new Error("Could not start secure sign-in.");
			return {
				id,
				client,
				scopes,
				encrypted,
				gmailCompose,
				registration,
				verifier: codeVerifier,
				challenge: codeChallenge,
			};
		});
		return details.client.generateAuthUrl({
			scope: details.scopes,
			state,
			access_type: "offline",
			prompt: "consent",
			code_challenge: details.challenge,
			code_challenge_method: CodeChallengeMethod.S256,
		});
	}
	async finish(query: URLSearchParams) {
		const state = query.get("state") ?? "";
		const { flow, tokens } = await this.#pending.redeem(state, async (flow) => {
			const code = mcpSignInCode(query);
			if (!code || (query.has("iss") && query.get("iss") !== "https://accounts.google.com"))
				throw new Error("Invalid Google sign-in reply. Start again from Apps.");
			const { tokens } = await flow.client.getToken({ code, codeVerifier: flow.verifier });
			return { flow, tokens };
		});
		if (!tokens.access_token) throw new Error("Google did not return an access token.");
		const granted = tokens.scope?.split(/\s+/);
		if (granted && flow.scopes.some((scope) => !granted.includes(scope))) {
			throw new Error("Google did not grant the selected access. Sign in again or choose a read-only connection.");
		}
		await this.#save(flow.id, flow, tokens, "replace");
		return flow.id;
	}
	async #save(
		id: string,
		{ encrypted, gmailCompose, registration }: GoogleAccount,
		credentials: Credentials,
		change: "replace" | "renew",
	) {
		await replaceMcpCredentials(
			this.db.sqlite,
			id,
			encrypted,
			this.secrets.encrypt(
				JSON.stringify({ google: credentials, registration, ...(gmailCompose ? { gmailCompose } : {}) }),
			),
			change,
		);
	}
	async token(id: string, rejected?: string): Promise<string> {
		const account = await this.#account(id);
		const { credentials, encrypted } = account;
		if (
			credentials.access_token &&
			credentials.access_token !== rejected &&
			(credentials.expiry_date == null || credentials.expiry_date > Date.now() + 60_000)
		)
			return credentials.access_token;
		const refreshToken = credentials.refresh_token;
		if (!refreshToken) throw new McpSignInRequired("The Google grant expired. Sign in again from Apps.");
		return this.#refresh.run(encrypted, async (signal) => {
			const client = this.#client(account.registration, undefined, signal);
			client.setCredentials(credentials);
			const { credentials: next } = await raceWithAbort(client.refreshAccessToken(), signal).catch(
				(error: unknown) => {
					const response = isRecord(error) && isRecord(error.response) ? error.response.data : undefined;
					if (
						isRecord(response) &&
						(response.error === "invalid_grant" ||
							response.error === "unauthorized_client" ||
							response.error === "invalid_client")
					)
						throw new McpSignInRequired("Google rejected this grant. Sign in again from Apps.", { cause: error });
					throw new Error("Google could not refresh this connection. Try again later.", { cause: error });
				},
			);
			if (!next.access_token) throw new McpSignInRequired("Sign in again to Google from Apps.");
			await this.#save(id, account, { ...next, refresh_token: next.refresh_token || refreshToken }, "renew");
			return next.access_token;
		});
	}
	close() {
		this.#pending.close();
		return this.#refresh.close();
	}
	cancel(id: string) {
		this.#pending.cancel(id);
	}
}
