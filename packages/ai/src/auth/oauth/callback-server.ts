import { oauthErrorCode } from "./device-http.ts";
import { type IncomingMessage, createServer, type ServerResponse } from "node:http";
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
export function invalidOAuthResponse(query: URLSearchParams): boolean {
	if (new Set(query.keys()).size !== query.size || query.get("iss") === "") return true;
	const error = query.get("error");
	if (error !== null) return query.has("code") || !error.trim();
	return query.has("error_description") || query.has("error_uri");
}

export function manualCode(input: string): { code?: string; state?: string } {
	const text = input.trim();
	if (!text) return {};
	const url = URL.parse(text);
	if (!url && !text.includes("code=")) {
		const separator = text.indexOf("#");
		if (separator < 0) return { code: text };
		return { code: text.slice(0, separator), state: text.slice(separator + 1).replace(/#.*$/s, "") };
	}
	const query = url?.searchParams ?? new URLSearchParams(text.slice(text.indexOf("?") + 1).split("#", 1)[0]);
	if (invalidOAuthResponse(query) || query.has("error")) return {};
	const code = query.get("code"),
		state = query.get("state");
	return { ...(code !== null && { code }), ...(state !== null && { state }) };
}

function loginFailure(cause: unknown): Error {
	return cause instanceof Error ? cause : new Error(typeof cause === "string" ? cause : "Login failed", { cause });
}

// The browser can go away while a provider is exchanging credentials.
export function sendCallbackPage(response: ServerResponse, status: number, html: string): void {
	if (response.destroyed) return;
	try {
		response.writeHead(status, oauthPageHeaders);
		response.end(html);
	} catch {
		response.destroy();
	}
}
export async function startOAuthCallbackServer<T>({
	providerName,
	signal,
	path,
	state,
	complete,
	host,
	port,
	timeoutMs,
	redirectHost,
}: OAuthCallbackServerOptions<T>): Promise<OAuthCallbackServer<T>> {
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
	const handle = async (request: IncomingMessage, response: ServerResponse) => {
		try {
			const url = new URL(request.url ?? "/", "http://localhost");
			if (request.method !== "GET" || url.pathname !== path) {
				sendCallbackPage(response, 404, oauthErrorHtml("Callback route not found."));
				return;
			}
			if (invalidOAuthResponse(url.searchParams)) {
				sendCallbackPage(response, 400, oauthErrorHtml("Invalid authorization response."));
				return;
			}
			if (state !== undefined && url.searchParams.get("state") !== state) {
				sendCallbackPage(response, 400, oauthErrorHtml("State mismatch."));
				return;
			}
			if (claimed || settled) {
				sendCallbackPage(response, 409, oauthErrorHtml("This sign-in has already been handled."));
				return;
			}
			const error = url.searchParams.get("error");
			if (error) {
				const detail = oauthErrorCode(error) ?? "Sign-in was declined";
				finish({ error: new Error(`${providerName} authorization failed: ${detail}`) });
				sendCallbackPage(response, 400, oauthErrorHtml(`${providerName} authorization failed.`, detail));
				return;
			}
			const code = url.searchParams.get("code");
			if (!code) {
				sendCallbackPage(response, 400, oauthErrorHtml("Missing authorization code."));
				return;
			}
			// Claim before the exchange awaits so a second callback cannot mint another credential.
			claimed = true;
			let value: T;
			try {
				value = await complete(code);
			} catch (error) {
				finish({ error: loginFailure(error) });
				return sendCallbackPage(
					response,
					502,
					oauthErrorHtml(`Couldn’t connect to ${providerName}. Return to tome and try again.`),
				);
			}
			if (settled) return sendCallbackPage(response, 409, oauthErrorHtml("This sign-in is no longer active."));
			finish({ value });
			sendCallbackPage(
				response,
				200,
				oauthSuccessHtml(`${providerName} is connected. You can close this tab and return to tome.`),
			);
		} catch {
			sendCallbackPage(response, 400, oauthErrorHtml("Invalid callback request."));
		}
	};
	const server = createServer((request, response) => {
		void handle(request, response);
	});
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(port, host, () => {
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
	if (timeoutMs !== undefined)
		timer = setTimeout(() => finish({ error: new Error(`${providerName} sign-in timed out`) }), timeoutMs);
	const addressHost = redirectHost ?? (host === "0.0.0.0" ? "127.0.0.1" : host === "::" ? "::1" : host);
	return {
		redirectUri: `http://${addressHost.includes(":") ? `[${addressHost}]` : addressHost}:${address.port}${path}`,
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
	async function readPrompt() {
		try {
			const signal = AbortSignal.any([controller.signal, interaction.signal]);
			const input = await interaction.prompt({ type: "manual_code", ...prompt, signal });
			return { input };
		} catch (error) {
			return { error: loginFailure(error) };
		} finally {
			callback?.cancel();
		}
	}
	try {
		const manual = readPrompt();
		const value = await callback?.wait();
		if (value !== undefined) return { type: "callback", value };
		const result = await manual;
		if ("error" in result) throw result.error;
		return { type: "manual", input: result.input ?? "" };
	} finally {
		controller.abort();
	}
}
