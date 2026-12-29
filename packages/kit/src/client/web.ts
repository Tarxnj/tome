import type { Static, TSchema } from "typebox";
import { parseJson } from "../json.ts";
import { readJsonSchema } from "../transport/schema.ts";
import { ObjectClient, type OpenConnection } from "../objects/reconnect.ts";
import { connectObjects } from "../objects/channel.ts";
import { socketChannel, socketOptions, type ObjectSocketOptions } from "../objects/socket.ts";
import { connectSocket } from "./index.ts";
import { memoryState, type ReadableState } from "../state/derived.ts";
import { notifyObserver } from "../state/observer.ts";
import { matchLocale } from "./languages.ts";
export { matchLocale, textDirection, type LocaleMatch, type TextDirection } from "./languages.ts";

/** Validate the startup payload of the current page. */
export function readPageData<S extends TSchema>(
	schema: S,
	element: { textContent: string | null } | null = document.getElementById("app-data"),
): Static<S> {
	if (!element?.textContent) throw new Error("Missing application data.");
	return readJsonSchema(schema, parseJson(element.textContent));
}

/** Acquire one authenticated object connection while any view is mounted. Use fresh credentials on reconnect. */
export function webObjects(open: Parameters<typeof connectSocket>[0], input: ObjectSocketOptions = {}) {
	return new ObjectClient(objectConnection(open, socketOptions(input)));
}

function objectConnection(
	open: Parameters<typeof connectSocket>[0],
	options: Required<ObjectSocketOptions>,
): OpenConnection {
	return (connected, disconnected) =>
		connectSocket(
			open,
			{
				opened(socket) {
					connected(connectObjects(socketChannel(socket, options)));
				},
				// socketChannel is the sole frame decoder.
				message() {},
				disconnected,
			},
			options,
		);
}

/** Match language and maximized script. The first supported language is the fallback. */
export function preferredLanguage<const T extends string>(
	supported: readonly [T, ...T[]],
	requested: readonly string[] = navigator.languages,
): T {
	return matchLocale(supported, requested).language;
}
export type ColorScheme = "light" | "dark";
type Preference = ColorScheme | "system";

export function preferredColorScheme(mode: Preference): ColorScheme {
	if (mode !== "system") return mode;
	return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

/** Apply the initial choice now. The returned cleanup stops device changes after unmount. */
export function watchColorScheme(mode: Preference, apply: (scheme: ColorScheme) => void) {
	if (mode !== "system") {
		apply(mode);
		return () => {};
	}
	const media = window.matchMedia("(prefers-color-scheme: dark)");
	const update = () => apply(media.matches ? "dark" : "light");
	update();
	media.addEventListener("change", update);
	return () => media.removeEventListener("change", update);
}

export type WebConnection = "connecting" | "online" | "offline" | "reconnecting" | "closed";
export interface WebSession<T> {
	readonly page: T;
	readonly objects: ObjectClient;
	readonly connection: ReadableState<WebConnection>;
	readonly language: ReadableState<string>;
	readonly scheme: ReadableState<ColorScheme>;
	readonly update: ReadableState<string | null>;
	readonly signal: AbortSignal;
	/** Call only after the user has saved outstanding edits. */
	applyUpdate(): boolean;
}

export interface WebApplication<S extends TSchema> extends ObjectSocketOptions {
	schema: S;
	element?: { textContent: string | null } | null;
	languages: readonly [string, ...string[]];
	scheme?: Preference;
	build: string;
	account(page: Static<S>): string;
	/** Identify the signed-in account and the serving bundle on every attempt. */
	open(request: {
		refresh: boolean;
		signal: AbortSignal;
	}): WebHandshake | undefined | Promise<WebHandshake | undefined>;
	mount(session: WebSession<Static<S>>): () => void;
	onAccountChange?(): void;
}

export interface WebHandshake {
	readonly account: string;
	readonly build: string;
	readonly socket: WebSocket;
}

/** Mount the local interface first. A different account retires the old shell rather than reusing its data. */
export function startWebApplication<S extends TSchema>(
	app: WebApplication<S>,
): WebSession<Static<S>> & { close(): void } {
	const options = socketOptions(app);
	const page = readPageData(app.schema, app.element);
	const identity = app.account(page);
	if (!identity || !app.build) throw new Error("Expected an application account and build.");
	const lifetime = new AbortController();
	const { signal } = lifetime;
	const objects = new ObjectClient();
	const connection = memoryState<WebConnection>(navigator.onLine === false ? "offline" : "connecting");
	const language = memoryState(preferredLanguage(app.languages));
	const mode = app.scheme ?? "system";
	const scheme = memoryState(preferredColorScheme(mode));
	const update = memoryState<string | null>(null);
	const stopScheme = watchColorScheme(mode, scheme.set);
	let active: { disconnect?: () => void } | undefined;
	let unmount: (() => void) | undefined;
	let tried = false;
	function pause() {
		const previous = active;
		active = undefined;
		previous?.disconnect?.();
		objects.close();
		if (!signal.aborted) connection.set("offline");
	}
	function close() {
		if (signal.aborted) return;
		lifetime.abort();
		stopScheme();
		pause();
		update.set(null);
		connection.set("closed");
		if (unmount) notifyObserver(unmount);
	}
	function resume() {
		if (signal.aborted || active) return;
		// State listeners and the handshake can pause the page before connectSocket returns.
		const attempt = {};
		active = attempt;
		let build: string | null = null;
		connection.set(tried ? "reconnecting" : "connecting");
		if (active !== attempt) return;
		const connect = objectConnection(async (refresh, opening) => {
			const retry = tried || refresh;
			tried = true;
			const session = await app.open({ refresh: retry, signal: opening });
			if (!session) return;
			if (opening.aborted || active !== attempt) {
				session.socket.close();
				return;
			}
			if (session.account !== identity) {
				close();
				session.socket.close();
				app.onAccountChange?.();
				return;
			}
			build = session.build && session.build !== app.build ? session.build : null;
			return session.socket;
		}, options);
		const disconnect = connect(
			(link) => {
				objects.connect(link);
				if (active !== attempt) return;
				connection.set("online");
				if (active === attempt) update.set(build);
			},
			() => {
				objects.close();
				if (active === attempt) connection.set("reconnecting");
			},
		);
		if (active === attempt) active.disconnect = disconnect;
		else disconnect();
	}
	const session = {
		page,
		objects,
		language,
		scheme,
		connection,
		update,
		signal,
		close,
		applyUpdate() {
			if (signal.aborted || update.getSnapshot() === null) return false;
			window.location.reload();
			return true;
		},
	};
	try {
		unmount = app.mount(session);
		window.addEventListener("languagechange", () => language.set(preferredLanguage(app.languages)), { signal });
		window.addEventListener("offline", pause, { signal });
		window.addEventListener("online", resume, { signal });
		window.addEventListener("pagehide", (event) => (event.persisted ? pause() : close()), { signal });
		window.addEventListener(
			"pageshow",
			(event) => {
				if (!event.persisted) return;
				language.set(preferredLanguage(app.languages));
				scheme.set(preferredColorScheme(mode));
				if (navigator.onLine !== false) resume();
			},
			{ signal },
		);
		if (navigator.onLine !== false) resume();
		return session;
	} catch (error) {
		close();
		throw error;
	}
}
