export {
	createResourceView,
	createSnapshotView,
	type ResourceViewSnapshot,
	type ResourceView,
	type ResourceViewOptions,
} from "./resource-view.ts";
import type { Static, TSchema } from "typebox";
import { Check } from "typebox/value";
import { heartbeatIntervalMs, heartbeatFrame } from "../transport/heartbeat.ts";
import { readEventData } from "../transport/event-data.ts";
import { raceWithAbort } from "../platform.ts";
import { isRecord, parseJson } from "../json.ts";
export { replicaSource, type ReplicaOptions } from "./replica.ts";
export {
	createHeldView,
	createWatchView,
	grantedView,
	type HeldValue,
	type LifetimeOptions,
} from "./lifetime.ts";

/** The application owns credentials. The client sends them only to the configured origin. */
export interface ClientOptions {
	readonly origin?: string;
	readonly authorize?: (headers: Headers) => void | Promise<void>;
	readonly unauthorized?: () => void;
	readonly fetch?: typeof fetch;
}

/** The server replied with a non-success status. Network and decoding failures have no HTTP status. */
export class ResponseError extends Error {
	readonly status: number;
	constructor(status: number, message: string) {
		super(message);
		this.name = "ResponseError";
		this.status = status;
	}
}

function responseError(text: string, status: number) {
	const fallback = `Request failed (${status})`;
	try {
		const parsed: unknown = parseJson(text);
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
	function requestJson(path: string, init: RequestInit = {}): Promise<unknown> {
		return raceWithAbort(request(path, init), init.signal ?? undefined);
	}
	async function request(path: string, init: RequestInit): Promise<unknown> {
		if (!path.startsWith("/") || /^\/[/\\]/.test(path) || /[\r\n\t]/.test(path))
			throw new Error("Expected a path on the application host.");
		const { signal } = init;
		signal?.throwIfAborted();
		const headers = new Headers(init.headers);
		await options.authorize?.(headers);
		signal?.throwIfAborted();
		if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
		const res = await (options.fetch ?? fetch)(origin ? `${origin.origin}${path}` : path, {
			...init,
			headers,
			credentials: "same-origin",
			redirect: "error",
		});
		try {
			signal?.throwIfAborted();
			if (res.status === 401) options.unauthorized?.();
		} catch (error) {
			void res.body?.cancel(error).catch(() => undefined);
			throw error;
		}
		// A custom transport may ignore the abort signal even after it returns headers.
		const text =
			signal && res.body
				? await new Response(res.body.pipeThrough(new TransformStream(), { signal })).text()
				: await res.text();
		if (!res.ok) throw new ResponseError(res.status, responseError(text, res.status));
		if (!text) return undefined;
		try {
			return parseJson(text);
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

/** Refresh the authoritative view on open or a missing event. Never replay a write. */
export function createEventSubscription<S extends TSchema>(
	schema: S,
	handlers: {
		apply(event: Static<S>): void;
		refresh(reason: "initial" | "reconnect" | "gap"): void;
		disconnected(): void;
	},
): SocketHandlers {
	let last = 0;
	return {
		opened(_socket, reconnected) {
			last = 0;
			handlers.refresh(reconnected ? "reconnect" : "initial");
		},
		message(message) {
			const update = readEventData(message.data);
			if (
				!isRecord(update) ||
				typeof update.sequence !== "number" ||
				!Number.isSafeInteger(update.sequence) ||
				update.sequence <= last ||
				update.event === undefined ||
				!Check(schema, update.event)
			)
				return;
			const gap = update.sequence !== last + 1;
			last = update.sequence;
			if (gap) handlers.refresh("gap");
			else handlers.apply(update.event);
		},
		disconnected: () => handlers.disconnected(),
	};
}

// A factory may resolve after the event fired. Some adapters expose only the numeric readyState.
const socketOpen = 1;
const socketClosing = 2;
const socketOpenTimeoutMs = 25_000;

/** Reopen a dropped connection with fresh credentials. The returned function cancels pending attempts. */
export function connectSocket(
	open: (refresh: boolean, signal: AbortSignal) => WebSocket | undefined | Promise<WebSocket | undefined>,
	handlers: SocketHandlers,
	options: { heartbeat?: boolean } = {},
) {
	const controller = new AbortController();
	const { signal } = controller;
	let socket: WebSocket | undefined;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let attempt = 0;

	function clearDeadline() {
		clearTimeout(timer);
		timer = undefined;
	}
	function deadline(ms: number, run: () => void) {
		clearDeadline();
		const ticket = setTimeout(() => {
			if (timer === ticket) run();
		}, ms);
		timer = ticket;
	}
	function retry() {
		if (signal.aborted) return;
		timer = setTimeout(connect, Math.min(8000, 400 * 2 ** attempt++));
		handlers.disconnected();
	}

	async function connect() {
		if (signal.aborted) return;
		const pending = new AbortController();
		const lookup = AbortSignal.any([signal, pending.signal]);
		deadline(socketOpenTimeoutMs, () => {
			pending.abort();
			retry();
		});
		let next: WebSocket | undefined;
		try {
			next = await open(attempt > 0, lookup);
		} catch {
			if (lookup.aborted) return;
			clearDeadline();
			return retry();
		}
		if (lookup.aborted) return next?.close();
		clearDeadline();
		if (!next) return retry();
		if (next.readyState >= socketClosing) return retry();
		const connection = next;
		socket = connection;
		const expectHeartbeat = () => {
			deadline(2 * heartbeatIntervalMs, () => {
				detach(connection);
				connection.close();
				attempt = 1;
				handlers.disconnected();
				void connect();
			});
		};
		connection.onmessage = (event) => {
			if (socket !== connection) return;
			// A quiet older host never opted in. Start its deadline only on an actual heartbeat.
			if (options.heartbeat && event.data === heartbeatFrame) return expectHeartbeat();
			handlers.message(event);
		};
		connection.onerror = () => connection.close();
		connection.onclose = () => {
			if (socket !== connection) return;
			detach(connection);
			retry();
		};
		const opened = () => {
			if (socket !== connection) return;
			clearDeadline();
			const reconnected = attempt > 0;
			attempt = 0;
			handlers.opened(connection, reconnected);
		};
		if (connection.readyState === socketOpen) opened();
		else {
			connection.onopen = opened;
			deadline(socketOpenTimeoutMs, () => {
				detach(connection);
				connection.close();
				retry();
			});
		}
	}

	function detach(connection: WebSocket) {
		clearDeadline();
		connection.onopen = connection.onmessage = connection.onclose = connection.onerror = null;
		socket = undefined;
	}

	void connect();
	return () => {
		controller.abort();
		clearDeadline();
		if (socket) {
			const current = socket;
			detach(current);
			current.close();
		}
	};
}
