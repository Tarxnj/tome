import { SignInAttempts } from "../../providers/server/sign-in-attempts.js";
import { Type } from "typebox";
import { GMAIL_COMPOSE_SCOPE, GMAIL_READ_SCOPE, googleAppScope, readSchema } from "@tome/shared";
import { CodeChallengeMethod, type Credentials, OAuth2Client } from "google-auth-library";
import type { TomeDb } from "../../../src/storage/database.js";
import type { SecretBox } from "../../../src/security.js";

const nullableToken = Type.Optional(Type.Union([Type.String(), Type.Null()]));
export const googleSettings = Type.Object({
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

type PendingGoogleSignIn = {
	id: string;
	redirect: string;
	verifier: string;
	challenge: string;
	scopes: string[];
	encrypted: string;
	gmailCompose: boolean;
};

export class GoogleWorkspaceAuth {
	readonly #pending = new SignInAttempts<PendingGoogleSignIn>();
	readonly #refresh = new Map<string, Promise<string>>();
	constructor(
		private readonly db: TomeDb,
		private readonly secrets: SecretBox,
	) {}

	async #account(id: string) {
		const app = (await this.db.listMcpServersRaw()).find((app) => app.id === id);
		const scope = app && googleAppScope(app.url);
		if (!app?.enabled || !app.envEnc || !scope) throw new Error("Enable a Google Workspace connection first.");
		const stored = readSchema(googleSettings, JSON.parse(this.secrets.decrypt(app.envEnc)));
		if (!stored.google) throw new Error("This app uses its own bearer token.");
		const gmailCompose = stored.gmailCompose === true && scope === GMAIL_READ_SCOPE;
		return {
			scopes: gmailCompose ? [scope, GMAIL_COMPOSE_SCOPE] : [scope],
			gmailCompose,
			credentials: stored.google,
			encrypted: app.envEnc,
		};
	}
	#client(redirect?: string) {
		const id = process.env.TOME_GOOGLE_CLIENT_ID;
		if (!id) throw new Error("Set TOME_GOOGLE_CLIENT_ID for the Workspace OAuth client, then sign in.");
		return new OAuth2Client({
			clientId: id,
			...(process.env.TOME_GOOGLE_CLIENT_SECRET !== undefined && {
				clientSecret: process.env.TOME_GOOGLE_CLIENT_SECRET,
			}),
			...(redirect !== undefined && { redirectUri: redirect }),
		});
	}
	async begin(id: string, redirect: string) {
		const client = this.#client(redirect);
		const { state, details } = await this.#pending.start(id, async () => {
			const { scopes, encrypted, gmailCompose } = await this.#account(id);
			const { codeVerifier, codeChallenge } = await client.generateCodeVerifierAsync();
			if (!codeChallenge) throw new Error("Could not start secure sign-in.");
			return { id, redirect, scopes, encrypted, gmailCompose, verifier: codeVerifier, challenge: codeChallenge };
		});
		return client.generateAuthUrl({
			scope: details.scopes,
			state,
			access_type: "offline",
			prompt: "consent",
			code_challenge: details.challenge,
			code_challenge_method: CodeChallengeMethod.S256,
		});
	}
	async finish(state: string, code: string) {
		const { flow, tokens } = await this.#pending.redeem(state, async (flow) => {
			if (!code) throw new Error("Sign-in was cancelled. Start again from Apps.");
			const { tokens } = await this.#client(flow.redirect).getToken({ code, codeVerifier: flow.verifier });
			return { flow, tokens };
		});
		if (!tokens.access_token) throw new Error("Google did not return an access token.");
		const granted = tokens.scope?.split(/\s+/);
		if (granted && flow.scopes.some((scope) => !granted.includes(scope))) {
			throw new Error("Google did not grant the selected access. Sign in again or choose a read-only connection.");
		}
		await this.#save(flow.id, flow.encrypted, tokens, flow.gmailCompose);
		return flow.id;
	}
	async #save(id: string, old: string, credentials: Credentials, gmailCompose: boolean) {
		const updated = await this.db.sqlite.runCounted(
			"UPDATE tome_app_mcp_servers SET env_enc=? WHERE id=? AND enabled=1 AND env_enc=?",
			this.secrets.encrypt(JSON.stringify({ google: credentials, ...(gmailCompose ? { gmailCompose } : {}) })),
			id,
			old,
		);
		if (!updated) throw new Error("The app connection changed during sign-in. Reconnect it from Apps.");
	}
	token(id: string): Promise<string> {
		const active = this.#refresh.get(id);
		if (active) return active;
		const read = this.#token(id).finally(() => this.#refresh.delete(id));
		this.#refresh.set(id, read);
		return read;
	}
	async #token(id: string) {
		const { credentials, encrypted, gmailCompose } = await this.#account(id);
		if (credentials.access_token && credentials.expiry_date && credentials.expiry_date > Date.now() + 60_000)
			return credentials.access_token;
		if (!credentials.refresh_token) throw new Error("Sign in to Google from Apps.");
		const client = this.#client();
		client.setCredentials(credentials);
		const { credentials: next } = await client.refreshAccessToken();
		if (!next.access_token) throw new Error("Reconnect Google from Apps.");
		await this.#save(
			id,
			encrypted,
			{ ...next, refresh_token: next.refresh_token || credentials.refresh_token },
			gmailCompose,
		);
		return next.access_token;
	}
	cancel(id: string) {
		this.#pending.cancel(id);
	}
}
