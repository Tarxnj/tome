import { cancelStream } from "@tome/ai/utils/abort";
import { McpError, mcpAuthorizationChallenge, type McpAuthorizationChallenge } from "@tome/mcp/client";
import { McpSignInRequired } from "@tome/mcp/oauth";
import { canUseApp } from "@tome/shared";

import type { SqliteExecutor } from "@tome/spine/sqlite";
import type { TomeDb } from "../../../src/storage/database.js";
import { hasGuestAccess } from "../../sharing/server/inherited-access.js";

export async function privateAppChat(db: TomeDb, channelId: string, tx: SqliteExecutor = db.sqlite) {
	const chat = await db.getChannel(channelId, tx);
	if (chat?.startedBy !== "user" || chat.parentChannelId || chat.movedTo || (await hasGuestAccess(tx, channelId)))
		return;
	return chat;
}

/** Dropping access cancels the original request even if access is restored before the reply. */
export class AppGrants {
	readonly #pending = new Set<() => void>();

	constructor(private agentIds: string[]) {}

	update(agentIds: string[]) {
		this.agentIds = agentIds;
		for (const check of this.#pending) check();
	}

	watch(chat: { agentId: string; profileId: string }, signal?: AbortSignal) {
		const agent = { id: chat.agentId, profileId: chat.profileId };
		const revoked = new AbortController();
		const check = () => {
			if (!canUseApp(agent, { enabled: true, agentIds: this.agentIds })) revoked.abort();
		};
		check();
		this.#pending.add(check);
		return {
			signal: signal ? AbortSignal.any([signal, revoked.signal]) : revoked.signal,
			revoked: revoked.signal,
			[Symbol.dispose]: () => {
				this.#pending.delete(check);
			},
		};
	}
}

export class GrantRefresh {
	// A new login has a different encrypted record, even if the app ID is unchanged.
	readonly #pending = new Map<string, Promise<string>>();
	readonly #stop = new AbortController();
	#closed = false;

	run(record: string, refresh: (signal: AbortSignal) => Promise<string>): Promise<string> {
		if (this.#closed) return Promise.reject(new Error("The connected apps service is closed."));
		const current = this.#pending.get(record);
		if (current) return current;
		const next = Promise.resolve()
			.then(() => refresh(this.#stop.signal))
			.finally(() => this.#pending.delete(record));
		this.#pending.set(record, next);
		return next;
	}

	async close() {
		this.#closed = true;
		if (!this.#pending.size) return;
		// A provider may already have rotated its token. Reserve one second of the desktop's five for saving it.
		const timer = setTimeout(() => this.#stop.abort(new Error("App renewal stopped during shutdown.")), 1_000);
		try {
			await Promise.allSettled(this.#pending.values());
		} finally {
			clearTimeout(timer);
		}
	}
}

class Offline extends TypeError {}

class Unavailable extends McpError {
	constructor(
		code: number,
		readonly delay: number,
	) {
		super(`The service is temporarily unavailable (HTTP ${code}).`, code);
	}
}

export function reconnectDelay(error: unknown, attempt: number) {
	// Initial discovery and five retries span about a minute offline.
	if (attempt >= 5) return;
	const delay = 2_000 * 2 ** attempt;
	if (error instanceof Unavailable) return error.delay <= 300_000 ? Math.max(delay, error.delay) : undefined;
	return error instanceof Offline || (error instanceof McpError && error.code === -32001) ? delay : undefined;
}

type Grant = string | ((rejected?: string) => Promise<string>) | undefined;

export function appFetch(
	endpoint: string,
	grant: Grant,
	refused: (error: Error, challenge?: McpAuthorizationChallenge) => void,
): typeof fetch {
	const origin = new URL(endpoint).origin;
	let lastAccess: string | undefined;
	return async (url, init) => {
		if (new URL(url instanceof Request ? url.url : url).origin !== origin)
			throw new Error("The MCP credential belongs to a different origin.");
		const cleanup = init?.method === "DELETE";
		const send = async (bearer?: string) => {
			init?.signal?.throwIfAborted();
			const headers = new Headers(init?.headers);
			if (bearer) headers.set("authorization", `Bearer ${bearer}`);
			lastAccess = bearer;
			try {
				return await fetch(url, { ...init, headers, redirect: "error" });
			} catch (error) {
				if (error instanceof TypeError && !init?.signal?.aborted)
					throw new Offline("Couldn’t reach this service. Check your network or the app address.");
				throw error;
			}
		};
		// End the old session with its own credential, even if the owner just changed accounts.
		if (cleanup) return send(lastAccess);
		const access = async (rejected?: string, challenge?: McpAuthorizationChallenge) => {
			if (typeof grant !== "function") return grant;
			try {
				return await grant(rejected);
			} catch (error) {
				if (error instanceof McpSignInRequired) refused(error, challenge ?? {});
				throw error;
			}
		};
		const bearer = await access();
		let response = await send(bearer);
		let hint = mcpAuthorizationChallenge(response.headers);
		if (response.status === 401 && typeof grant === "function" && (!hint?.error || hint.error === "invalid_token")) {
			cancelStream(response.body);
			init?.signal?.throwIfAborted();
			response = await send(await access(bearer, hint));
			hint = mcpAuthorizationChallenge(response.headers);
		}
		if (response.status === 401 || (response.status === 403 && hint?.error === "insufficient_scope")) {
			const error = new McpError(
				typeof grant === "string"
					? "The service rejected this connection. Check the access token in Apps."
					: grant
						? "The service rejected this grant. Sign in again from Apps."
						: "This app requires sign-in.",
				response.status,
			);
			cancelStream(response.body);
			refused(error, typeof grant === "string" ? undefined : (hint ?? {}));
			throw error;
		}
		if ([408, 429, 500, 502, 503, 504].includes(response.status)) {
			const header = response.headers.get("retry-after")?.trim() ?? "";
			const delay = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - Date.now();
			cancelStream(response.body);
			throw new Unavailable(response.status, delay || 0);
		}
		// Some proxies echo the request headers in their error pages.
		if (!response.ok && grant && response.status >= 300) {
			cancelStream(response.body);
			return new Response(null, { status: response.status });
		}
		return response;
	};
}
