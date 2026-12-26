import { discoverMcpAuthorization, type McpAuthorizationChallenge } from "@tome/mcp/client";
import { isGitHubApp, AppRegistrationSchema, type AppRegistration, readSchema } from "@tome/shared";
import { beginMcpSignIn, refreshMcpGrant, McpSignInRequired, type McpSignIn } from "@tome/mcp/oauth";
import { Type, type Static } from "typebox";
import type { TomeDb } from "../../../src/storage/database.js";
import { SignInAttempts } from "@tome/spine/auth/node";
import { HttpError } from "@tome/spine/http";
import { assertPublicHttpUrl, type SecretBox } from "../../../src/security.js";
import { replaceMcpCredentials } from "./connection-store.js";
import { GrantRefresh } from "./app-grants.js";

export const signInHints = {
	registration: Type.Optional(AppRegistrationSchema),
	registeredIssuer: Type.Optional(Type.String()),
	clientId: Type.Optional(Type.String()),
	metadata: Type.Optional(Type.String()),
	initialScope: Type.Optional(Type.String()),
};

export const accountSchema = Type.Object({
	issuer: Type.String(),
	tokenEndpoint: Type.String(),
	clientId: Type.String(),
	resource: Type.String(),
	access: Type.String(),
	refresh: Type.Optional(Type.String()),
	expires: Type.Optional(Type.Number()),
	secret: Type.Optional(Type.String()),
	authMethod: Type.Optional(Type.Union([Type.Literal("client_secret_basic"), Type.Literal("client_secret_post")])),
	redirect: Type.String(),
	scope: Type.Optional(Type.String()),
	metadata: Type.Optional(Type.String()),
	initialScope: Type.Optional(Type.String()),
	registered: Type.Optional(Type.Boolean()),
});
type Account = Static<typeof accountSchema>;
export function savedClient(data: { remoteOAuth?: Account | null; registration?: AppRegistration; clientId?: string }) {
	const account = data.remoteOAuth;
	if (account?.registered)
		return { clientId: account.clientId, ...(account.secret && { clientSecret: account.secret }) };
	return data.registration ?? (data.clientId ? { clientId: data.clientId } : undefined);
}
type AuthorizationFlow = {
	id: string;
	old: string | null;
	session: McpSignIn;
	hints: Pick<Account, "metadata" | "initialScope" | "registered">;
};

async function checkAddress(url: URL, resource: URL) {
	if (url.origin !== resource.origin) await assertPublicHttpUrl(url.href, { bypassCache: true });
}

export class McpOAuth {
	readonly #pending = new SignInAttempts<AuthorizationFlow>();
	readonly #refresh = new GrantRefresh();
	constructor(
		private readonly db: TomeDb,
		private readonly secrets: SecretBox,
	) {}

	async #read(id: string) {
		const row = await this.db.getMcpServer(id);
		if (!row?.enabled || row.transport !== "http") throw new Error("Enable this MCP app first.");
		const data = row.envEnc
			? readSchema(
					Type.Object({
						remoteOAuth: Type.Union([accountSchema, Type.Null()]),
						...signInHints,
					}),
					JSON.parse(this.secrets.decrypt(row.envEnc)),
				)
			: undefined;
		const account = data?.remoteOAuth;
		return {
			url: new URL(row.url),
			old: row.envEnc,
			account,
			client: data && savedClient(data),
			registeredIssuer: account?.registered ? account.issuer : data?.registeredIssuer,
			metadata: account?.metadata ?? data?.metadata,
			initialScope: account?.initialScope ?? data?.initialScope,
		};
	}
	async #prepare(id: string, redirect: string, state: string, hint: McpAuthorizationChallenge, signal: AbortSignal) {
		const { url, account, old, client, registeredIssuer, metadata, initialScope } = await this.#read(id);
		const source = hint.resourceMetadata ?? metadata;
		const preferredIssuer = registeredIssuer ?? account?.issuer;
		const auth = await discoverMcpAuthorization(url, {
			signal,
			...(preferredIssuer && { preferredIssuer }),
			...(source && { challenge: { resourceMetadata: source } }),
			checkEndpoint: (target) => checkAddress(target, url),
		});
		if (registeredIssuer && auth.issuer !== registeredIssuer)
			throw new HttpError(409, "The sign-in service changed. Choose Change sign-in to register this app again.");
		const authorize = new URL(auth.authorizationEndpoint);
		const scopes = new Set<string>();
		const sameIssuer = account && account.issuer === auth.issuer && account.resource === auth.resource;
		const changed = !!account && !sameIssuer;
		const previous = sameIssuer ? account.scope : undefined;
		const original = !account && !hint.error && hint.scope ? hint.scope : initialScope;
		const requested = changed ? auth.scope : (hint.scope ?? previous ?? original ?? auth.scope);
		for (const scope of [previous, requested]) {
			for (const item of scope?.split(/\s+/) ?? []) if (item) scopes.add(item);
		}
		let clientId: string | undefined;
		let secret: string | undefined;
		if (isGitHubApp(url.href)) {
			if (
				auth.issuer !== "https://github.com/login/oauth" ||
				authorize.href !== "https://github.com/login/oauth/authorize" ||
				auth.tokenEndpoint !== "https://github.com/login/oauth/access_token"
			)
				throw new Error("GitHub sign-in metadata changed.");
			clientId = client?.clientId ?? process.env.TOME_GITHUB_CLIENT_ID;
			secret = client ? client.clientSecret : process.env.TOME_GITHUB_CLIENT_SECRET;
			if (!clientId) throw new Error("Enter your registered client for GitHub in Apps, or choose Access token.");
		} else if (client && (!account || sameIssuer)) {
			clientId = client.clientId;
		} else if (
			account &&
			sameIssuer &&
			account.redirect === redirect &&
			account.tokenEndpoint === auth.tokenEndpoint
		) {
			clientId = account.clientId;
			secret = account.secret;
		} else {
			const document = process.env.TOME_MCP_CLIENT_METADATA_URL;
			if (auth.supportsClientMetadata && document) {
				const address = URL.parse(document);
				if (
					address?.protocol !== "https:" ||
					address.pathname === "/" ||
					address.username ||
					address.password ||
					address.hash
				)
					throw new Error(
						"Set TOME_MCP_CLIENT_METADATA_URL to the HTTPS location of the client metadata document.",
					);
				clientId = address.href;
			} else {
				if (!auth.registrationEndpoint)
					throw new Error(
						"This server needs a registered client ID. Change sign-in to enter one or use an access token.",
					);
			}
		}
		const session = await beginMcpSignIn(
			{ ...auth, ...(scopes.size && { scope: [...scopes].join(" ") }) },
			{
				redirect,
				state,
				signal,
				...(clientId && { client: { clientId, ...(secret && { secret, authMethod: "client_secret_post" }) } }),
				checkEndpoint: (target) => checkAddress(target, url),
			},
		);
		return {
			id,
			old,
			session,
			hints: {
				...(source && { metadata: source }),
				...(!changed && original && { initialScope: original }),
				...(client && client.clientId === clientId && { registered: true }),
			},
		};
	}
	async begin(id: string, redirect: string, hint: McpAuthorizationChallenge = {}) {
		const { details } = await this.#pending.start(id, (state, signal) =>
			this.#prepare(id, redirect, state, hint, signal),
		);
		return details.session.url;
	}

	async #store(id: string, old: string | null, account: Account, change: "replace" | "renew") {
		await replaceMcpCredentials(
			this.db.sqlite,
			id,
			old,
			this.secrets.encrypt(JSON.stringify({ remoteOAuth: account })),
			change,
		);
		return account.access;
	}

	async finish(query: URLSearchParams) {
		const state = query.get("state") ?? "";
		const { flow, grant } = await this.#pending.redeem(state, async (flow) => {
			const { old } = await this.#read(flow.id);
			if (old !== flow.old) throw new Error("The connection changed during sign-in.");
			return { flow, grant: await flow.session.complete(query) };
		});
		await this.#store(flow.id, flow.old, { ...grant, ...flow.hints }, "replace");
		return flow.id;
	}

	async token(id: string, rejected?: string): Promise<string> {
		const { account, old, url } = await this.#read(id);
		if (!account || !old) throw new McpSignInRequired("Sign in to this app.");
		if (account.access !== rejected && (account.expires === undefined || account.expires > Date.now() + 30000))
			return account.access;
		return this.#refresh.run(old, async (signal) => {
			try {
				const updated = await refreshMcpGrant(account, {
					signal,
					checkEndpoint: (target) => checkAddress(target, url),
				});
				return this.#store(id, old, updated, "renew");
			} catch (error) {
				if (error instanceof McpSignInRequired && error.clientRejected && !account.registered) {
					const { metadata, initialScope } = account;
					const cleared = this.secrets.encrypt(JSON.stringify({ remoteOAuth: null, metadata, initialScope }));
					await replaceMcpCredentials(this.db.sqlite, id, old, cleared, "replace");
				}
				throw error;
			}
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
