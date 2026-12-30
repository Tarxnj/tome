import { Type, type Static } from "typebox";
import { raceWithAbort } from "../platform.ts";
import { isRecord, jsonEqual } from "../json.ts";
import { immutable } from "../json-tree.ts";
import type { ReadableState } from "../state/derived.ts";
import { closeOnce, ListenerSet, notifyObserver } from "../state/observer.ts";
import { createReferenceHost, type ReferenceRequest } from "../transport/references.ts";
import {
	checked,
	binaryMethod,
	getMethod,
	getMember,
	objectId,
	objectScope,
	invocation,
	type ObjectContract,
	type ObjectMember,
} from "./contract.ts";
import { type BoundObject, type ObjectService, ObjectUnavailable, type SuspendObject } from "./service.ts";

export type ObjectRequest =
	| ReferenceRequest
	| { op: "open"; type: string; version: number; key: unknown }
	| { op: "invoke"; key: string; method: string; input: unknown }
	| { op: "observe"; type: string; version: number; key: unknown; member: ObjectMember }
	| { op: "listen"; key: string };
export type ObjectNotice =
	| { kind: "changed"; key: string; paused?: boolean }
	| { kind: "revoked"; key: string }
	| { kind: "event"; key: string; value: unknown };

/** Bound to a single authenticated caller. Credentials are never read from object requests. */
export interface ObjectLink {
	readonly signal: AbortSignal;
	call(request: ObjectRequest, signal?: AbortSignal): Promise<unknown>;
	subscribe(listener: (notice: ObjectNotice) => void): () => void;
	close(): void;
}

interface Lease<P> {
	readonly slot: Slot<P>;
	readonly member: ObjectMember | undefined;
	readonly stop: AbortController;
	listening?: Promise<null>;
	detach?: () => void;
	resumePending?: boolean;
}

interface Slot<P> {
	readonly scope: string;
	readonly identity: string;
	readonly key: unknown;
	service: ObjectService<P>;
	instance: BoundObject;
	calls: AbortController;
	paused?: boolean;
	handles: Set<string>;
	checking?: { dirty: boolean; stop: AbortController; targets: Set<string> };
}

function serviceKey(contract: Pick<ObjectContract, "name" | "version">) {
	return `${contract.name}@${contract.version}`;
}

function index<P>(services: readonly ObjectService<P>[]) {
	const all = new Map<string, ObjectService<P>>();
	const names = new Set<string>();
	for (const root of services) {
		const { name, version } = root.contract;
		if (names.has(name)) throw new TypeError(`Duplicate object service: ${name}`);
		names.add(name);
		for (const service of [root, ...(root.versions ?? [])]) {
			const key = serviceKey(service.contract);
			if (
				typeof service.bind !== "function" ||
				typeof service.canRead !== "function" ||
				service.contract.name !== name ||
				(service !== root && service.contract.version >= version) ||
				all.has(key)
			)
				throw new TypeError(`Invalid object service: ${key}`);
			all.set(key, service);
		}
	}
	return all;
}

export type ObjectVisitor<T> = { readonly connection: string; readonly value: T };
type Connection<P> = {
	id: string;
	holds(identity: string): boolean;
	principal: P;
	close(): void;
	notify(scope: string, member?: ObjectMember, source?: ObjectContract): void;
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
		const identity = this.#scope(contract, checked(contract.key, key));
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

	#scope(contract: ObjectContract, key: unknown) {
		return this.#services.get(serviceKey(contract))?.identify?.(key) ?? objectScope(contract, key);
	}
	#invalidate(id: string, member?: ObjectMember, source?: ObjectContract) {
		for (const link of this.#links) link.notify(id, member, source);
	}
	/** Notify only clients already holding this identity. They read their own authorized projections. */
	invalidate<C extends ObjectContract>(type: C, key: Static<C["key"]>, member?: ObjectMember) {
		this.#invalidate(this.#scope(type, checked(type.key, key)), member && getMember(type, member).member, type);
	}
	revoke(matches: (principal: Principal) => boolean) {
		for (const link of [...this.#links]) if (matches(link.principal)) link.close();
	}
	/** Validate the new selection before switching. Retire handles whose version or identity is no longer served. */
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
		const handles = new Map<string, Lease<Principal>>();
		const admissions = new Map<AbortController, ObjectService<Principal>>();
		const send = (notice: ObjectNotice) => {
			for (const listener of listeners.snapshot()) notifyObserver(() => listener(notice), this.#onError);
		};
		const revoke = (key: string) => {
			if (!handles.has(key)) return;
			refs.revoke(key);
			send({ kind: "revoked", key });
		};
		const retire = (slot: Slot<Principal>) => {
			for (const key of [...slot.handles]) revoke(key);
		};
		const pause = (key: string) => {
			const lease = handles.get(key);
			if (lease?.member?.kind === "event") lease.resumePending = true;
			send({ kind: "changed", key, paused: true });
		};
		const listen = (key: string, lease: Lease<Principal>, abort?: AbortSignal) => {
			const { member, slot, stop } = lease;
			const instance = slot.instance;
			const channel = abort ? AbortSignal.any([stop.signal, abort]) : stop.signal;
			const current = () => !channel.aborted && slot.instance === instance;
			const ready = () => {
				if (!current()) return false;
				if (!lease.resumePending) return true;
				delete lease.resumePending;
				send({ kind: "changed", key, paused: false });
				return current();
			};
			const start = async () => {
				if (member?.kind !== "event" || !current()) throw new ObjectUnavailable();
				if (slot.paused) {
					pause(key);
					return null;
				}
				if (!instance.listen) throw new ObjectUnavailable();
				const off = await instance.listen(
					member,
					(value) => {
						if (ready()) send({ kind: "event", key, value });
					},
					channel,
				);
				if (!current()) {
					notifyObserver(off, this.#onError);
					throw new ObjectUnavailable();
				}
				lease.detach = off;
				ready();
				return null;
			};
			lease.listening = Promise.resolve()
				.then(() => raceWithAbort(start(), channel))
				.catch(() => {
					if (!channel.aborted && slot.instance !== instance && lease.listening)
						return slot.paused ? null : lease.listening;
					revoke(key);
					throw new ObjectUnavailable();
				});
			return lease.listening;
		};
		const permitsMember = async (
			service: ObjectService<Principal>,
			key: unknown,
			member: ObjectMember,
			signal: AbortSignal,
		) => {
			if (!service.canMember) return false;
			return (await raceWithAbort(service.canMember(principal, key, member, signal), signal)) === true;
		};
		const changed = async (slot: Slot<Principal>, member?: ObjectMember) => {
			if (slot.paused) return;
			const check = slot.checking ?? { dirty: false, stop: new AbortController(), targets: new Set<string>() };
			for (const key of slot.handles) {
				if (!member || jsonEqual(handles.get(key)?.member, member)) check.targets.add(key);
			}
			if (!check.targets.size) return;
			if (slot.checking) {
				slot.checking.dirty = true;
				return;
			}
			const active = slot.instance;
			const checking = check.stop.signal;
			slot.checking = check;
			let allowed = false;
			const denied = new Set<string>();
			do {
				check.dirty = false;
				denied.clear();
				try {
					allowed = (await raceWithAbort(slot.service.canRead(principal, slot.key, checking), checking)) === true;
					if (allowed)
						for (const key of check.targets) {
							const lease = handles.get(key);
							if (!lease?.member) continue;
							const signal = AbortSignal.any([checking, lease.stop.signal]);
							try {
								if (!(await permitsMember(slot.service, slot.key, lease.member, signal))) denied.add(key);
							} catch (error) {
								if (checking.aborted) return;
								if (lease.stop.signal.aborted) continue;
								denied.add(key);
								notifyObserver(() => this.#onError?.(error));
							}
						}
				} catch (error) {
					if (!checking.aborted) notifyObserver(() => this.#onError?.(error));
					allowed = false;
				}
				if (checking.aborted || slots.get(slot.identity)?.instance !== active) return;
			} while (allowed && check.dirty);
			delete slot.checking;
			if (!allowed) return retire(slot);
			for (const key of check.targets) {
				if (!slot.handles.has(key)) continue;
				if (denied.has(key)) revoke(key);
				else if (handles.get(key)?.member?.kind !== "event") send({ kind: "changed", key });
			}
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
				(member) => onCurrent((slot) => void changed(slot, member)),
				() => onCurrent(retire),
				(wait) => onCurrent((slot) => suspend(slot, wait)),
			);
			return active;
		};
		const replace = (slot: Slot<Principal>, next: BoundObject) => {
			const previous = slot.instance;
			const calls = slot.calls;
			slot.calls = new AbortController();
			slot.instance = next;
			calls.abort(new ObjectUnavailable());
			slot.checking?.stop.abort();
			delete slot.checking;
			for (const key of slot.handles) {
				const lease = handles.get(key);
				if (lease?.detach) {
					const { detach } = lease;
					delete lease.detach;
					notifyObserver(detach, this.#onError);
				}
			}
			void this.#dispose(previous);
		};
		const rebind = (slot: Slot<Principal>, next: ObjectService<Principal> | undefined, resume = false) => {
			try {
				if (!next || this.#scope(next.contract, slot.key) !== slot.scope) return retire(slot);
				if (slot.paused && !resume) {
					slot.service = next;
					return;
				}
				const active = bind(next, slot.key, slot.identity);
				delete slot.paused;
				slot.service = next;
				replace(slot, active);
				for (const key of slot.handles) {
					const lease = handles.get(key);
					if (lease?.listening) notifyObserver(() => listen(key, lease));
				}
				void changed(slot);
			} catch (error) {
				retire(slot);
				notifyObserver(() => this.#onError?.(error));
			}
		};
		const suspend = (slot: Slot<Principal>, wait: Parameters<SuspendObject>[0]) => {
			const unavailable = async () => {
				throw new ObjectUnavailable();
			};
			const idle: BoundObject = {
				read: unavailable,
				change: unavailable,
				close: closeOnce(() => {
					detach();
				}),
			};
			const settle = (available: boolean) => {
				if (slots.get(slot.identity)?.instance !== idle) return;
				if (available) rebind(slot, slot.service, true);
				else retire(slot);
			};
			// A route may already be ready. Register cleanup and pause every lease before resuming any of them.
			let starting = true;
			let detach: () => void;
			try {
				detach = wait((available) => (starting ? queueMicrotask(() => settle(available)) : settle(available)));
			} catch (error) {
				retire(slot);
				notifyObserver(() => this.#onError?.(error));
				return;
			}
			slot.paused = true;
			replace(slot, idle);
			for (const key of slot.handles) pause(key);
			starting = false;
		};
		// A compatible replacement keeps handles but ends every call into the previous instance.
		const run = async (
			slot: Slot<Principal>,
			abort: AbortSignal,
			start: (signal: AbortSignal) => Promise<unknown>,
		) => {
			const stop = AbortSignal.any([abort, slot.calls.signal]);
			try {
				const result = await raceWithAbort(start(stop), stop);
				stop.throwIfAborted();
				return result;
			} catch (error) {
				if (stop.aborted) throw new ObjectUnavailable();
				throw error;
			}
		};
		const change = async (slot: Slot<Principal>, input: unknown, signal: AbortSignal) => {
			const result = await run(slot, signal, (stop) => slot.instance.change(input, stop));
			this.#invalidate(slot.scope);
			return result;
		};
		const connection: Connection<Principal> = {
			id: globalThis.crypto.randomUUID(),
			holds: (scope) => [...slots.values()].some((slot) => slot.scope === scope),
			principal,
			close: () => {
				if (signal.aborted) return;
				this.#links.delete(connection);
				options.signal?.removeEventListener("abort", connection.close);
				closed.abort(new ObjectUnavailable());
				listeners.clear();
				refs.close();
			},
			notify(scope, member, source) {
				for (const slot of slots.values()) {
					if (slot.scope === scope)
						void changed(slot, slot.service.contract.version === source?.version ? member : undefined);
				}
			},
			rebind: () => {
				for (const [controller, service] of admissions) {
					if (this.#services.get(serviceKey(service.contract)) !== service)
						controller.abort(new ObjectUnavailable());
				}
				for (const slot of [...slots.values()]) {
					const next = this.#services.get(serviceKey(slot.service.contract));
					if (next !== slot.service) rebind(slot, next);
				}
			},
		};
		this.#links.add(connection);
		options.signal?.addEventListener("abort", connection.close, { once: true });
		const acquire = async (
			service: ObjectService<Principal>,
			raw: unknown,
			stop: AbortSignal,
			selector?: ObjectMember,
		) => {
			const key = checked(service.contract.key, raw);
			const identity = objectId(service.contract, key);
			const scope = this.#scope(service.contract, key);
			const member = selector && getMember(service.contract, selector).member;
			const allowed = await raceWithAbort(service.canRead(principal, key, stop), stop);
			stop.throwIfAborted();
			if (allowed !== true) throw new ObjectUnavailable();
			if (member && !(await permitsMember(service, key, member, stop))) throw new ObjectUnavailable();
			stop.throwIfAborted();
			if (this.#services.get(serviceKey(service.contract)) !== service) throw new ObjectUnavailable();
			const slot: Slot<Principal> = slots.get(identity) ?? {
				identity,
				scope,
				key,
				service,
				handles: new Set<string>(),
				instance: bind(service, key, identity),
				calls: new AbortController(),
			};
			const lease: Lease<Principal> = { slot, member, stop: new AbortController() };
			let handle: string;
			try {
				handle = refs.publish(
					(op, abort) => {
						const active = slot.instance;
						if (member && (op === "change" || member.kind === "event" || !active.readMember)) return;
						return {
							read: () =>
								run(slot, abort, async (stop) =>
									member ? active.readMember?.(member, stop, lease.stop.signal) : active.read(stop),
								),
							change: async (input) => {
								if (binaryMethod(getMethod(slot.service.contract, input.method))) throw new ObjectUnavailable();
								return change(slot, input, abort);
							},
						};
					},
					async () => {
						handles.delete(handle);
						lease.stop.abort(new ObjectUnavailable());
						if (lease.detach) notifyObserver(lease.detach);
						if (!slot.handles.delete(handle) || slot.handles.size) return;
						slots.delete(identity);
						slot.checking?.stop.abort();
						this.#announce(scope);
						await this.#dispose(slot.instance);
					},
				);
			} catch (error) {
				if (!slot.handles.size) await this.#dispose(slot.instance);
				throw error;
			}
			slot.handles.add(handle);
			handles.set(handle, lease);
			slots.set(identity, slot);
			if (slot.handles.size === 1) this.#announce(scope);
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
				if (request.op === "read" && handles.get(request.key)?.slot.paused) {
					pause(request.key);
					throw new ObjectUnavailable();
				}
				if (request.op === "listen") {
					const lease = handles.get(request.key);
					if (!lease || lease.listening) throw new ObjectUnavailable();
					return listen(request.key, lease, abort);
				}
				if (request.op === "invoke") {
					const lease = handles.get(request.key);
					if (!lease || lease.member) throw new ObjectUnavailable();
					const { slot } = lease;
					const stop = abort ? AbortSignal.any([lease.stop.signal, abort]) : lease.stop.signal;
					return change(slot, { method: request.method, input: request.input }, stop);
				}
				if (request.op !== "open" && request.op !== "observe") return refs.call(request, abort);
				const service = this.#services.get(serviceKey({ name: request.type, version: request.version }));
				if (!service || service.contract.name !== request.type || service.contract.version !== request.version)
					throw new ObjectUnavailable();
				if (request.op === "observe" && !request.member) throw new ObjectUnavailable();
				if (admissions.size >= this.#limit) throw new Error("Admission limit reached.");
				const pending = new AbortController();
				admissions.set(pending, service);
				try {
					const stop = AbortSignal.any(abort ? [abort, signal, pending.signal] : [signal, pending.signal]);
					return await acquire(service, request.key, stop, request.op === "observe" ? request.member : undefined);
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
