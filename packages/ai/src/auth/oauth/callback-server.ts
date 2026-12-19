import { createServer, type ServerResponse } from "node:http";
import { oauthErrorHtml, oauthPageHeaders, oauthSuccessHtml } from "../../utils/oauth-page.ts";
import type { ProviderAuthInteraction } from "../auth-provider.ts";
interface OAuthCallbackServerOptions<T> {
	providerName: string;
	host: string;
	port: number;
	path: string;
	redirectHost?: string;
	state?: string;
	complete: (code: string) => Promise<T>;
	signal?: AbortSignal;
	timeoutMs?: number;
}
interface OAuthCallbackServer<T> {
	redirectUri: string;
	wait(): Promise<T | undefined>;
	cancel(): void;
	close(): void;
}
export function manualCode(input: string): { code?: string; state?: string } {
	const text = input.trim();
	if (!text) return {};
	const url = URL.parse(text);
	if (!url && !text.includes("code=")) {
		const [code = "", state] = text.split("#", 2);
		return state === undefined ? { code } : { code, state };
	}
	const query = url?.searchParams ?? new URLSearchParams(text.slice(text.indexOf("?") + 1).split("#", 1)[0]);
	const code = query.get("code"),
		state = query.get("state");
	return { ...(code !== null && { code }), ...(state !== null && { state }) };
}

export async function startOAuthCallbackServer<T>(
	options: OAuthCallbackServerOptions<T>,
): Promise<OAuthCallbackServer<T>> {
	const { providerName, signal } = options;
	if (signal?.aborted) throw new Error("Login cancelled");
	const waiting = Promise.withResolvers<T | undefined>();
	void waiting.promise.catch(() => {});
	let claimed = false,
		settled = false,
		timer: ReturnType<typeof setTimeout> | undefined;
	const finish = (result: { value: T | undefined } | { error: Error }) => {
		if (settled) return;
		settled = true;
		if (timer) clearTimeout(timer);
		signal?.removeEventListener("abort", abort);
		if ("error" in result) waiting.reject(result.error);
		else waiting.resolve(result.value);
	};
	const abort = () => finish({ error: new Error("Login cancelled") });
	const send = (response: ServerResponse, status: number, html: string) => {
		response.writeHead(status, oauthPageHeaders);
		response.end(html);
	};
	const handle = async (request: import("node:http").IncomingMessage, response: ServerResponse) => {
		try {
			const url = new URL(request.url ?? "/", "http://localhost");
			if (request.method !== "GET" || url.pathname !== options.path) {
				send(response, 404, oauthErrorHtml("Callback route not found."));
				return;
			}
			if (options.state !== undefined && url.searchParams.get("state") !== options.state) {
				send(response, 400, oauthErrorHtml("State mismatch."));
				return;
			}
			if (claimed || settled) {
				send(response, 409, oauthErrorHtml("This sign-in has already been handled."));
				return;
			}
			const error = url.searchParams.get("error");
			if (error) {
				const detail = url.searchParams.get("error_description") ?? error;
				send(response, 400, oauthErrorHtml(`${providerName} authorization failed.`, detail));
				finish({ error: new Error(`${providerName} authorization failed: ${detail}`) });
				return;
			}
			const code = url.searchParams.get("code");
			if (!code) {
				send(response, 400, oauthErrorHtml("Missing authorization code."));
				return;
			}
			// Claim before the exchange awaits so a second callback cannot mint another credential.
			claimed = true;
			try {
				const value = await options.complete(code);
				if (settled) return send(response, 409, oauthErrorHtml("This sign-in is no longer active."));
				send(
					response,
					200,
					oauthSuccessHtml(`${providerName} is connected. You can close this tab and return to tome.`),
				);
				finish({ value });
			} catch (error) {
				const failure = error instanceof Error ? error : new Error(String(error));
				send(response, 502, oauthErrorHtml(`Couldn’t connect to ${providerName}. Return to tome and try again.`));
				finish({ error: failure });
			}
		} catch {
			try {
				if (!response.headersSent && !response.destroyed) {
					send(response, 400, oauthErrorHtml("Invalid callback request."));
				} else if (!response.destroyed) {
					response.destroy();
				}
			} catch {
				response.destroy();
			}
		}
	};
	const server = createServer((request, response) => {
		void handle(request, response);
	});
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(options.port, options.host, () => {
			server.off("error", reject);
			resolve();
		});
	});
	const address = server.address();
	if (!address || typeof address === "string") {
		server.close();
		throw new Error("OAuth callback server did not bind to TCP");
	}
	if (signal?.aborted) {
		server.close();
		server.closeAllConnections();
		throw new Error("Login cancelled");
	}
	server.on("error", (error) => finish({ error }));
	signal?.addEventListener("abort", abort, { once: true });
	if (options.timeoutMs !== undefined)
		timer = setTimeout(() => finish({ error: new Error(`${providerName} sign-in timed out`) }), options.timeoutMs);
	const host =
		options.redirectHost ?? (options.host === "0.0.0.0" ? "127.0.0.1" : options.host === "::" ? "::1" : options.host);
	return {
		redirectUri: `http://${host.includes(":") ? `[${host}]` : host}:${address.port}${options.path}`,
		wait: () => waiting.promise,
		cancel() {
			if (!claimed) finish({ value: undefined });
		},
		close() {
			finish({ error: new Error("OAuth callback server closed") });
			server.close();
			// A browser preconnect can otherwise retain this login's state after the port is reused.
			server.closeAllConnections();
		},
	};
}
export async function waitForCallbackOrManualInput<T>(
	interaction: ProviderAuthInteraction,
	callback: OAuthCallbackServer<T> | undefined,
	prompt: { message: string; placeholder: string },
): Promise<{ type: "callback"; value: T } | { type: "manual"; input: string }> {
	const controller = new AbortController();
	let failure: Error | undefined;
	const manual = interaction
		.prompt({ type: "manual_code", ...prompt, signal: AbortSignal.any([controller.signal, interaction.signal]) })
		.then((input) => {
			callback?.cancel();
			return input;
		})
		.catch((error) => {
			failure = error instanceof Error ? error : new Error(String(error));
			callback?.cancel();
			return undefined;
		});
	try {
		const value = await callback?.wait();
		if (value !== undefined) return { type: "callback", value };
		if (failure) throw failure;
		const input = await manual;
		if (failure) throw failure;
		return { type: "manual", input: input ?? "" };
	} finally {
		controller.abort();
	}
}
