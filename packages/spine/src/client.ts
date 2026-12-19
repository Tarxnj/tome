import type { Static, TSchema } from "typebox";
import { Check } from "typebox/value";

/** The application owns credentials. The client sends them only to the configured origin. */
export interface ClientOptions {
	readonly origin?: string;
	readonly authorize?: (headers: Headers) => void | Promise<void>;
	readonly unauthorized?: () => void;
	readonly fetch?: typeof fetch;
}

function responseError(text: string, status: number) {
	const fallback = `Request failed (${status})`;
	try {
		const parsed: unknown = JSON.parse(text);
		if (parsed && typeof parsed === "object" && "error" in parsed && typeof parsed.error === "string")
			return parsed.error || fallback;
		return fallback;
	} catch {
		return text || fallback;
	}
}

/** Create a schema-checked client. An expired credential invalidates the session without retrying a write. */
export function createClient(options: ClientOptions = {}) {
	const origin = options.origin === undefined ? undefined : new URL(options.origin);
	if (origin && origin.protocol !== "http:" && origin.protocol !== "https:")
		throw new Error("Expected an HTTP or HTTPS application origin.");
	async function requestJson(path: string, init: RequestInit = {}): Promise<unknown> {
		if (!path.startsWith("/") || /^\/[/\\]/.test(path) || /[\r\n\t]/.test(path))
			throw new Error("Expected a path on the application host.");
		const headers = new Headers(init.headers);
		await options.authorize?.(headers);
		if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
		const res = await (options.fetch ?? fetch)(origin ? `${origin.origin}${path}` : path, {
			...init,
			headers,
			credentials: "same-origin",
			redirect: "error",
		});
		if (res.status === 401) options.unauthorized?.();
		const text = await res.text();
		if (!res.ok) throw new Error(responseError(text, res.status));
		if (!text) return undefined;
		try {
			return JSON.parse(text);
		} catch {
			throw new Error("Invalid response from tome.");
		}
	}

	async function requestData<S extends TSchema>(schema: S, path: string, init?: RequestInit): Promise<Static<S>> {
		const data = await requestJson(path, init);
		if (!Check(schema, data)) throw new Error("Invalid response from tome.");
		return data;
	}
	return { requestJson, requestData };
}

export interface SocketHandlers {
	opened(socket: WebSocket, reconnected: boolean): void;
	message(event: MessageEvent): void;
	disconnected(): void;
}

/** Reopen a dropped connection with fresh credentials. The returned function cancels pending attempts. */
export function connectSocket(
	open: (refresh: boolean, signal: AbortSignal) => WebSocket | undefined | Promise<WebSocket | undefined>,
	handlers: SocketHandlers,
) {
	const controller = new AbortController();
	const { signal } = controller;
	let socket: WebSocket | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let attempt = 0;

	function retry() {
		if (signal.aborted) return;
		timer = setTimeout(connect, Math.min(8000, 400 * 2 ** attempt++));
		handlers.disconnected();
	}

	async function connect() {
		if (signal.aborted) return;
		let next: WebSocket | undefined;
		try {
			next = await open(attempt > 0, signal);
		} catch {
			return retry();
		}
		if (!next) return retry();
		if (signal.aborted) return next.close();
		socket = next;
		const connection = next;
		connection.onopen = () => {
			if (socket !== connection) return;
			const reconnected = attempt > 0;
			attempt = 0;
			handlers.opened(connection, reconnected);
		};
		connection.onmessage = (event) => {
			if (socket === connection) handlers.message(event);
		};
		connection.onerror = () => connection.close();
		connection.onclose = () => {
			if (socket !== connection) return;
			detach(connection);
			retry();
		};
	}

	function detach(connection: WebSocket) {
		connection.onopen = connection.onmessage = connection.onclose = connection.onerror = null;
		socket = undefined;
	}

	void connect();
	return () => {
		controller.abort();
		clearTimeout(timer);
		if (socket) {
			const current = socket;
			detach(current);
			current.close();
		}
	};
}
