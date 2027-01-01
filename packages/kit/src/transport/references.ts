import type { Static } from "typebox";
import type { ResourceViewOptions } from "../client/resource-view.ts";
import { copyJson, isRecord } from "../json.ts";
import { isTimerInterval, raceWithAbort } from "../platform.ts";
import { closeOnce, ListenerSet, notifyObserver } from "../state/observer.ts";
import type { CallClient } from "./calls.ts";
import { frameStore, readFrame } from "./frames.ts";
import { openLiveResource, type LiveResource } from "./live.ts";
import type { Resource, ResourceContract } from "./resources.ts";
import { readSchema } from "./schema.ts";

export type ReferenceRequest =
	| { op: "read"; key: string; after?: string; textEdits?: boolean; compactEdits?: boolean }
	| { op: "change"; key: string; input: unknown }
	| { op: "release"; key: string };

type ReferenceClient = Pick<CallClient<ReferenceRequest>, "call">;
type ReferenceOperation = "read" | "change";

export interface ForwardOptions {
	/** Abort when the connection closes or this grant ends. */
	signal: AbortSignal;
	allow(operation: ReferenceOperation): boolean;
	onReleaseError?(error: unknown): void;
}

export interface ReferenceHost<C extends ResourceContract> {
	/** Publish only resources for this connection. Return undefined when access ends. Authority is checked before invoking the operation and before replying. */
	publish(
		resolve: (operation: ReferenceOperation, signal: AbortSignal) => Resource<C> | undefined,
		onRelease?: () => Promise<void>,
	): string;
	/** Give this peer a new key for a dedicated upstream reference. Releasing it ends both handles. */
	forward(client: ReferenceClient, key: string, options: ForwardOptions): string;
	call(request: unknown, signal?: AbortSignal): Promise<unknown>;
	revoke(key: string): void;
	close(): void;
}

const denied = () => new Error("Reference unavailable.");

/** Bind one host to one authenticated channel. Disconnects and expirations invalidate pending reads. */
export function createReferenceHost<C extends ResourceContract>(
	contract: C,
	{
		limit = 128,
		lifetimeMs = 300_000,
		onReleaseError,
	}: {
		limit?: number | undefined;
		lifetimeMs?: number | null | undefined;
		onReleaseError?(error: unknown): void;
	} = {},
): ReferenceHost<C> {
	if (!Number.isSafeInteger(limit) || limit < 1 || (lifetimeMs !== null && !isTimerInterval(lifetimeMs)))
		throw new RangeError("Invalid reference limits.");
	type Target = {
		read(): Promise<unknown>;
		change(input: Static<C["change"]>): Promise<unknown>;
	};
	type Entry = {
		resolve: (op: ReferenceOperation, signal: AbortSignal) => Target | undefined;
		detach?: () => Promise<void>;
		expires: number;
		timer: ReturnType<typeof setTimeout> | undefined;
		revoked: AbortController;
	};
	const references = new Map<string, Entry>();
	const frames = frameStore();
	let closed = false;
	function releaseEntry(key: string) {
		const entry = references.get(key);
		if (!entry) return;
		references.delete(key);
		clearTimeout(entry.timer);
		frames.clear(key);
		entry.revoked.abort(denied());
		return entry.detach?.();
	}
	function revoke(key: string) {
		notifyObserver(() => releaseEntry(key), onReleaseError);
	}
	function find(key: string) {
		const entry = references.get(key);
		if (!entry) throw denied();
		if (Date.now() >= entry.expires) {
			revoke(key);
			throw denied();
		}
		return entry;
	}
	function publish(resolve: Entry["resolve"], detach?: Entry["detach"]) {
		if (closed) throw denied();
		if (references.size >= limit) {
			const now = Date.now();
			for (const [key, entry] of references) if (now >= entry.expires) revoke(key);
			if (references.size >= limit) throw new Error("Reference limit reached.");
		}
		const key = globalThis.crypto.randomUUID();
		const timer = lifetimeMs === null ? undefined : setTimeout(() => revoke(key), lifetimeMs);
		if (typeof timer === "object") timer.unref?.();
		references.set(key, {
			resolve,
			...(detach && { detach }),
			timer,
			expires: lifetimeMs === null ? Infinity : Date.now() + lifetimeMs,
			revoked: new AbortController(),
		});
		return key;
	}
	return {
		publish,
		forward(client, upstream, { signal, allow, onReleaseError }) {
			signal.throwIfAborted();
			const release = () => revoke(key);
			const source = Symbol();
			async function send(request: ReferenceRequest, stopped: AbortSignal) {
				try {
					return await client.call(request, stopped);
				} catch {
					// A peer may see neither the upstream key nor details of an upstream failure.
					throw denied();
				}
			}
			const key = publish(
				(op, stopped) => {
					if (allow(op) !== true) return;
					return {
						async read() {
							const previous = frames.previous(source);
							try {
								const reply = await send(
									{
										op: "read",
										key: upstream,
										...(previous && { after: previous.token, textEdits: true, compactEdits: true }),
									},
									stopped,
								);
								stopped.throwIfAborted();
								const next = readFrame(reply, previous);
								const value = readSchema<C["view"]>(contract.view, next.value);
								frames.remember(source, key, next);
								return value;
							} catch {
								frames.drop(source);
								throw denied();
							}
						},
						change: (input) => send({ op: "change", key: upstream, input }, stopped),
					};
				},
				async () => {
					signal.removeEventListener("abort", release);
					try {
						await client.call({ op: "release", key: upstream });
					} catch (error) {
						notifyObserver(() => onReleaseError?.(error));
					}
				},
			);
			signal.addEventListener("abort", release, { once: true });
			return key;
		},
		async call(request, signal) {
			signal?.throwIfAborted();
			if (!isRecord(request) || typeof request.key !== "string") throw denied();
			const { key, op } = request;
			if (op === "release") {
				const releasing = releaseEntry(key);
				if (releasing) await raceWithAbort(releasing, signal);
				return null;
			}
			if (op !== "read" && op !== "change") throw denied();
			const entry = find(key);
			const stopped = signal ? AbortSignal.any([entry.revoked.signal, signal]) : entry.revoked.signal;
			const target = entry.resolve(op, stopped);
			if (!target) throw denied();
			const checkAccess = () => {
				stopped.throwIfAborted();
				if (find(key) !== entry || !entry.resolve(op, stopped)) throw denied();
				stopped.throwIfAborted();
			};
			stopped.throwIfAborted();
			try {
				if (op === "read") {
					const base = request.after;
					if (base !== undefined && (typeof base !== "string" || base.length > 256)) throw denied();
					const value = await raceWithAbort(target.read(), stopped);
					return frames.frame(key, readSchema<C["view"]>(contract.view, copyJson(value)), base, {
						text: request.textEdits === true,
						compact: request.compactEdits === true,
					});
				}
				if (!Object.hasOwn(request, "input")) throw denied();
				const input = readSchema<C["change"]>(contract.change, copyJson(request.input));
				const result = await raceWithAbort(target.change(input), stopped);
				return readSchema<C["result"]>(contract.result, copyJson(result));
			} finally {
				// Errors can contain the same private information as successful replies.
				checkAccess();
			}
		},
		revoke,
		close() {
			closed = true;
			for (const key of references.keys()) revoke(key);
		},
	};
}
export interface LiveReference<C extends ResourceContract> extends LiveResource<C> {
	/** Forget cached state immediately, then tell the owner to release its handle. */
	release(): Promise<void>;
}

/** Use the ordered call channel for refreshes and mutations. Supply its disconnect signal. */
export function connectReference<C extends ResourceContract>(
	contract: C,
	key: string,
	client: ReferenceClient,
	options: ResourceViewOptions & { signal?: AbortSignal } = {},
): LiveReference<C> {
	const stopped = Object.freeze({ status: "unavailable" as const });
	const listeners = new ListenerSet();
	const { signal } = options;
	const changes = new AbortController();
	let released = false;
	let detach: (() => void) | undefined;
	const active = () => {
		if (released) throw denied();
	};
	const view = openLiveResource(
		contract,
		{
			read(after, abort) {
				active();
				return client.call(
					{ key, op: "read", ...(after && { after, textEdits: true, compactEdits: true }) },
					abort,
				);
			},
			change(input, signal) {
				active();
				return client.call({ key, op: "change", input }, signal);
			},
		},
		options,
	);
	function notify() {
		for (const listener of listeners.snapshot()) notifyObserver(listener, options.onListenerError);
	}
	function disconnectView() {
		const unsubscribe = detach;
		detach = undefined;
		if (unsubscribe) notifyObserver(unsubscribe, options.onListenerError);
	}
	function stop() {
		released = true;
		changes.abort(denied());
		signal?.removeEventListener("abort", stop);
		disconnectView();
		notify();
		listeners.clear();
	}
	if (signal?.aborted) stop();
	else signal?.addEventListener("abort", stop, { once: true });
	return {
		getSnapshot: () => (released ? stopped : view.getSnapshot()),
		subscribe(listener) {
			if (released) return () => {};
			const unsubscribe = listeners.subscribe(() => listener(), disconnectView);
			if (listeners.size === 1) {
				try {
					detach = view.subscribe(notify);
				} catch (error) {
					listeners.clear();
					throw error;
				}
				if (released) disconnectView();
			}
			return unsubscribe;
		},
		async change(input: Static<C["change"]>, signal?: AbortSignal) {
			active();
			return view.change(input, signal ? AbortSignal.any([changes.signal, signal]) : changes.signal);
		},
		refresh: view.refresh,
		release: closeOnce(async () => {
			if (released) return;
			stop();
			await raceWithAbort(client.call({ key, op: "release" }, signal), signal);
		}),
	};
}
