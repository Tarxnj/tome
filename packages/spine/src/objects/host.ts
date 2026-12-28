import { Type, type Static } from "typebox";
import { raceWithAbort } from "../platform.ts";
import { isRecord, jsonEqual } from "../json.ts";
import { immutable } from "../json-tree.ts";
import type { ReadableState } from "../state/derived.ts";
import { closeOnce, ListenerSet, notifyObserver } from "../state/observer.ts";
import { createReferenceHost, type ReferenceRequest } from "../transport/references.ts";
import { checked, objectId, invocation, type ObjectContract } from "./contract.ts";
import { type BoundObject, type ObjectService, ObjectUnavailable } from "./service.ts";

export type ObjectRequest = ReferenceRequest | { op: "open"; type: string; version: number; key: unknown };
export type ObjectNotice = { kind: "changed" | "revoked"; key: string };

/** Bound to a single authenticated caller. Credentials are never read from object requests. */
export interface ObjectLink {
	readonly signal: AbortSignal;
	call(request: ObjectRequest, signal?: AbortSignal): Promise<unknown>;
	subscribe(listener: (notice: ObjectNotice) => void): () => void;
	close(): void;
}

interface Slot<P> {
	readonly identity: string;
	readonly key: unknown;
	service: ObjectService<P>;
	instance: BoundObject;
	handles: Set<string>;
	checking?: { dirty: boolean; stop: AbortController };
}

function index<P>(services: readonly ObjectService<P>[]) {
	const byName = new Map<string, ObjectService<P>>();
	for (const service of services) {
		const { name } = service.contract;
		if (typeof service.bind !== "function" || typeof service.canRead !== "function")
			throw new TypeError("Invalid object service.");
		if (byName.has(name)) throw new TypeError(`Duplicate object service: ${name}`);
		byName.set(name, service);
	}
	return byName;
}

export type ObjectVisitor<T> = { readonly connection: string; readonly value: T };
type Connection<P> = {
	id: string;
	holds(identity: string): boolean;
	principal: P;
	close(): void;
	notify(identity: string): void;
	rebind(): void;
};

const wire = { view: Type.Unknown(), change: invocation, result: Type.Unknown() };

/** One registry per application or worker. Each connection owns its handles and its view of each object. */
export class ObjectHost<Principal> {
	#services: Map<string, ObjectService<Principal>>;
	readonly #links = new Set<Connection<Principal>>();
	readonly #presence = new Map<string, ListenerSet>();
	readonly #closing = new Set<Promise<void>>();
	readonly #onError: ((error: unknown) => void) | undefined;
	readonly #limit: number;
	#closed = false;
	constructor(
		services: readonly ObjectService<Principal>[],
		options: { limit?: number; onError?: (error: unknown) => void } = {},
	) {
		this.#services = index(services);
		this.#onError = options.onError;
		this.#limit = options.limit ?? 128;
		if (!Number.isSafeInteger(this.#limit) || this.#limit < 1) throw new RangeError("Invalid handle limit.");
	}

	#dispose(bound: BoundObject) {
		const pending = (async () => bound.close())().catch((error) => notifyObserver(() => this.#onError?.(error)));
		this.#closing.add(pending);
		void pending.finally(() => this.#closing.delete(pending));
		return pending;
	}

	#announce(identity: string) {
		const group = this.#presence.get(identity);
		if (group) for (const listener of group.snapshot()) notifyObserver(listener, this.#onError);
	}

	/** Local observation. Choose explicitly which fields of a caller may be shared. */
	presence<C extends ObjectContract, T>(
		contract: C,
		key: Static<C["key"]>,
		project: (principal: Principal) => T,
	): ReadableState<readonly ObjectVisitor<T>[]> {
		const identity = objectId(contract, checked(contract.key, key));
		let current: readonly ObjectVisitor<T>[] = Object.freeze([]);
		return {
			getSnapshot: () => {
				const peers = [...this.#links].filter((link) => link.holds(identity));
				if (peers.length !== current.length || peers.some((link, i) => current[i]?.connection !== link.id)) {
					current = immutable(peers.map((link) => ({ connection: link.id, value: project(link.principal) })));
				}
				return current;
			},
			subscribe: (listener) => {
				if (this.#closed) return () => {};
				const group = this.#presence.get(identity) ?? new ListenerSet();
				this.#presence.set(identity, group);
				return group.subscribe(
					() => listener(),
					() => this.#presence.delete(identity),
				);
			},
		};
	}

	#invalidate(id: string) {
		for (const link of this.#links) link.notify(id);
	}
	/** Notify only clients already holding this identity. They read their own authorized projections. */
	invalidate<C extends ObjectContract>(type: C, key: Static<C["key"]>) {
		this.#invalidate(objectId(type, checked(type.key, key)));
	}
	revoke(matches: (principal: Principal) => boolean) {
		for (const link of [...this.#links]) if (matches(link.principal)) link.close();
	}
	/** Validate a complete selection before switching. A removed or version-changed type revokes old handles. */
	async replace(services: readonly ObjectService<Principal>[]) {
		await this.prepare(services)();
	}

	/** Validate before updating related services. Publish synchronously once, then await cleanup. */
	prepare(services: readonly ObjectService<Principal>[]) {
		const current = this.#services;
		if (this.#closed) throw new ObjectUnavailable();
		const next = index(services);
		for (const [name, service] of next) {
			const previous = this.#services.get(name)?.contract;
			if (previous?.version === service.contract.version && !jsonEqual(previous, service.contract))
				throw new TypeError(`Change the object version when the contract changes: ${name}`);
		}
		return () => {
			if (this.#closed || this.#services !== current) throw new ObjectUnavailable();
			this.#services = next;
			for (const link of this.#links) link.rebind();
			return Promise.all(this.#closing).then(() => {});
		};
	}

	connect(principal: Principal, options: { signal?: AbortSignal } = {}): ObjectLink {
		options.signal?.throwIfAborted();
		if (this.#closed) throw new ObjectUnavailable();
		const closed = new AbortController();
		const signal = closed.signal;
		const listeners = new ListenerSet<[ObjectNotice]>();
		const refs = createReferenceHost(wire, { limit: this.#limit, lifetimeMs: null });
		const slots = new Map<string, Slot<Principal>>();
		const admissions = new Map<AbortController, ObjectService<Principal>>();
		const send = (slot: Slot<Principal>, kind: ObjectNotice["kind"]) => {
			for (const key of [...slot.handles])
				for (const listener of listeners.snapshot()) notifyObserver(() => listener({ kind, key }), this.#onError);
		};
		const retire = (slot: Slot<Principal>) => {
			send(slot, "revoked");
			for (const key of [...slot.handles]) refs.revoke(key);
		};
		const changed = async (slot: Slot<Principal>) => {
			if (slot.checking) {
				slot.checking.dirty = true;
				return;
			}
			const active = slot.instance;
			const check = { dirty: false, stop: new AbortController() };
			const checking = check.stop.signal;
			slot.checking = check;
			let allowed: boolean;
			do {
				check.dirty = false;
				try {
					allowed = (await raceWithAbort(slot.service.canRead(principal, slot.key, checking), checking)) === true;
				} catch (error) {
					if (!checking.aborted) notifyObserver(() => this.#onError?.(error));
					allowed = false;
				}
				if (checking.aborted || slots.get(slot.identity)?.instance !== active) return;
			} while (allowed && check.dirty);
			delete slot.checking;
			if (allowed) send(slot, "changed");
			else retire(slot);
		};
		const bind = (service: ObjectService<Principal>, key: unknown, id: string) => {
			let active: BoundObject | undefined;
			const onCurrent = (handler: (slot: Slot<Principal>) => void) => {
				const slot = slots.get(id);
				if (active && slot?.instance === active) handler(slot);
			};
			active = service.bind(
				principal,
				key,
				() => onCurrent(changed),
				() => onCurrent(retire),
			);
			return active;
		};
		const connection: Connection<Principal> = {
			id: globalThis.crypto.randomUUID(),
			holds: (identity) => slots.has(identity),
			principal,
			close: () => {
				if (signal.aborted) return;
				this.#links.delete(connection);
				options.signal?.removeEventListener("abort", connection.close);
				closed.abort(new ObjectUnavailable());
				listeners.clear();
				refs.close();
			},
			notify(id) {
				const slot = slots.get(id);
				if (slot) void changed(slot);
			},
			rebind: () => {
				for (const [controller, service] of admissions) {
					if (this.#services.get(service.contract.name) !== service) controller.abort(new ObjectUnavailable());
				}
				for (const slot of [...slots.values()]) {
					const { name, version } = slot.service.contract;
					const next = this.#services.get(name);
					if (next === slot.service) continue;
					if (next?.contract.version !== version) {
						retire(slot);
						continue;
					}
					const previous = slot.instance;
					try {
						slot.instance = bind(next, slot.key, slot.identity);
					} catch (error) {
						retire(slot);
						notifyObserver(() => this.#onError?.(error));
						continue;
					}
					slot.service = next;
					slot.checking?.stop.abort();
					delete slot.checking;
					void this.#dispose(previous);
					void changed(slot);
				}
			},
		};
		this.#links.add(connection);
		options.signal?.addEventListener("abort", connection.close, { once: true });
		const acquire = async (service: ObjectService<Principal>, raw: unknown, stop: AbortSignal) => {
			const key = checked(service.contract.key, raw);
			const identity = objectId(service.contract, key);
			const allowed = await raceWithAbort(service.canRead(principal, key, stop), stop);
			stop.throwIfAborted();
			if (allowed !== true || this.#services.get(service.contract.name) !== service) throw new ObjectUnavailable();
			const slot = slots.get(identity) ?? {
				identity,
				key,
				service,
				handles: new Set<string>(),
				instance: bind(service, key, identity),
			};
			let handle: string;
			try {
				handle = refs.publish(
					(_op, abort) => {
						const active = slot.instance;
						return {
							read: () => active.read(abort),
							change: async (input) => {
								const value = await active.change(input, abort);
								this.#invalidate(identity);
								return value;
							},
						};
					},
					async () => {
						if (!slot.handles.delete(handle) || slot.handles.size) return;
						slots.delete(identity);
						slot.checking?.stop.abort();
						this.#announce(identity);
						await this.#dispose(slot.instance);
					},
				);
			} catch (error) {
				if (!slot.handles.size) await this.#dispose(slot.instance);
				throw error;
			}
			slot.handles.add(handle);
			slots.set(identity, slot);
			if (slot.handles.size === 1) this.#announce(identity);
			return handle;
		};
		return {
			signal,
			close: connection.close,
			subscribe: (listener) => (signal.aborted ? () => {} : listeners.subscribe(listener)),
			call: async (request, abort) => {
				signal.throwIfAborted();
				abort?.throwIfAborted();
				if (!isRecord(request)) throw new ObjectUnavailable();
				if (request.op !== "open") return refs.call(request, abort);
				const service = this.#services.get(request.type);
				if (!service || service.contract.version !== request.version) throw new ObjectUnavailable();
				if (admissions.size >= this.#limit) throw new Error("Admission limit reached.");
				const pending = new AbortController();
				admissions.set(pending, service);
				try {
					const stop = AbortSignal.any(abort ? [abort, signal, pending.signal] : [signal, pending.signal]);
					return await acquire(service, request.key, stop);
				} finally {
					admissions.delete(pending);
				}
			},
		};
	}

	readonly close = closeOnce(async () => {
		this.#closed = true;
		for (const link of this.#links) link.close();
		this.#services.clear();
		for (const group of this.#presence.values()) group.clear();
		this.#presence.clear();
		await Promise.all(this.#closing);
	});
}
