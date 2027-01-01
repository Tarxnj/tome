import type { Static } from "typebox";
import type { ResourceViewSnapshot, ResourceView } from "../client/resource-view.ts";
import { raceWithAbort } from "../platform.ts";
import { ListenerSet, notifyObserver } from "../state/observer.ts";
import {
	checked,
	getMember,
	type MemberSchema,
	type MemberInput,
	type MemberName,
	type MemberValue,
	type ObjectMember,
	type ObjectContract,
} from "./contract.ts";
import { openObject, listenObject, openSelection, type ObjectView } from "./client.ts";
import type { ObjectLink } from "./host.ts";
import { ObjectUnavailable } from "./service.ts";

const loading = Object.freeze({ status: "loading" });
const unavailable = Object.freeze({ status: "unavailable" });
type Binding<V> = { view: V; signal: AbortSignal; unsubscribe?: () => void };

export type OpenConnection = (connected: (link: ObjectLink) => void, disconnected: () => void) => () => void;

/** One current connection per client. Switching immediately forgets every old view. Only reads resume. */
export class ObjectClient {
	#link: ObjectLink | undefined;
	readonly #listeners = new ListenerSet();
	readonly #open: OpenConnection | undefined;
	#opening = false;
	#stop: (() => void) | undefined;
	constructor(open?: OpenConnection) {
		this.#open = open;
	}

	#notify() {
		for (const listener of this.#listeners.snapshot()) notifyObserver(listener);
	}
	#drop() {
		const current = this.#link;
		this.#link = undefined;
		current?.signal.removeEventListener("abort", this.#lost);
		if (current) notifyObserver(() => current.close());
	}
	readonly #lost = () => {
		if (!this.#link && !this.#opening) return;
		this.#opening = false;
		this.#drop();
		this.#notify();
	};
	connect(link: ObjectLink) {
		link.signal.throwIfAborted();
		if (link === this.#link) return;
		this.#drop();
		this.#opening = false;
		this.#link = link;
		link.signal.addEventListener("abort", this.#lost, { once: true });
		this.#notify();
	}
	close() {
		this.#opening = false;
		this.#drop();
		const stop = this.#stop;
		this.#stop = undefined;
		if (stop) notifyObserver(stop);
		this.#notify();
	}
	readonly #listen = (listener: () => void) => {
		const detach = this.#listeners.subscribe(listener, () => {
			if (this.#open) this.close();
		});
		if (!this.#open || this.#stop || this.#link) {
			listener();
			return detach;
		}
		let live = true;
		let stop: (() => void) | undefined;
		this.#stop = () => {
			live = false;
			stop?.();
		};
		this.#opening = true;
		try {
			stop = this.#open(
				(link) => {
					if (live) this.connect(link);
					else link.close();
				},
				() => {
					if (live) this.#lost();
				},
			);
			if (!live) stop();
			else if (this.#opening) listener();
		} catch {
			this.#lost();
		}
		return detach;
	};

	/** Create a lazy view. React, terminal and other observers share a lease while mounted. */
	view<C extends ObjectContract>(
		type: C,
		raw: Static<C["key"]>,
		options: {
			fallback?: () => ObjectView<C>;
			/** Wait for this connection's first authorized read. Never replay a call on a replacement link. */
			waitWhileOpening?: boolean;
		} = {},
	): ObjectView<C> {
		const key = checked<C["key"]>(type.key, raw);
		const { waitWhileOpening } = options;
		const { view, current, pending } = this.#observe<Static<C["view"]>, ObjectView<C>>(
			(link, signal) => openObject(link, type, key, { signal }),
			options.fallback,
		);
		return {
			...view,
			async call(method, input, options) {
				const wait = waitWhileOpening && pending();
				if (wait) {
					const signal = options?.signal ? AbortSignal.any([wait.signal, options.signal]) : wait.signal;
					signal.throwIfAborted();
					input = structuredClone(input);
					await raceWithAbort(wait.ready, signal);
					signal.throwIfAborted();
				}
				const active = current();
				if (active?.view.getSnapshot().status !== "ready") throw new ObjectUnavailable();
				const signal = options?.signal ? AbortSignal.any([active.signal, options.signal]) : active.signal;
				signal.throwIfAborted();
				return raceWithAbort(active.view.call(method, input, { signal }), signal);
			},
		};
	}

	field<C extends ObjectContract, N extends MemberName<C, "fields">>(
		type: C,
		key: Static<C["key"]>,
		name: N,
	): ResourceView<MemberValue<C, "fields", N>> {
		return this.#member<C, "fields", N>(type, key, { kind: "field", name });
	}
	keyed<C extends ObjectContract, N extends MemberName<C, "keyed">>(
		type: C,
		key: Static<C["key"]>,
		name: N,
		item: MemberInput<C, "keyed", N>,
	): ResourceView<MemberValue<C, "keyed", N>> {
		return this.#member<C, "keyed", N>(type, key, { kind: "keyed", name, key: item });
	}
	query<C extends ObjectContract, N extends MemberName<C, "queries">>(
		type: C,
		key: Static<C["key"]>,
		name: N,
		input: MemberInput<C, "queries", N>,
	): ResourceView<MemberValue<C, "queries", N>> {
		return this.#member<C, "queries", N>(type, key, { kind: "query", name, input });
	}

	/** Events are delivered in order while connected. A new connection never replays old events. */
	on<C extends ObjectContract, N extends MemberName<C, "events">>(
		type: C,
		raw: Static<C["key"]>,
		name: N,
		listener: (event: MemberValue<C, "events", N>) => void,
		onState?: (state: "ready" | "loading" | "unavailable") => void,
	) {
		const key = checked<C["key"]>(type.key, raw);
		const { value } = getMember(type, { kind: "event", name });
		let stop: AbortController | undefined;
		type Status = "loading" | "ready" | "unavailable";
		let last: Status | undefined;
		const transition = (next: Status) => {
			if (last === next) return;
			last = next;
			notifyObserver(() => onState?.(next));
		};
		const detach = this.#listen(() => {
			stop?.abort();
			const link = this.#link;
			if (!link) {
				transition(this.#opening ? "loading" : "unavailable");
				return;
			}
			stop = new AbortController();
			const { signal } = stop;
			const state = (status: Status) => {
				if (!signal.aborted) transition(status);
			};
			state("loading");
			const emit = (item: unknown) => {
				if (!signal.aborted) notifyObserver(() => listener(checked<MemberSchema<C, "events", N>>(value, item)));
			};
			void listenObject(
				link,
				type,
				key,
				name,
				emit,
				() => state("unavailable"),
				signal,
				(available) => state(available ? "ready" : "unavailable"),
			).catch(() => state("unavailable"));
		});
		return () => {
			detach();
			stop?.abort();
		};
	}

	#member<C extends ObjectContract, G extends "fields" | "keyed" | "queries", N extends MemberName<C, G>>(
		type: C,
		raw: Static<C["key"]>,
		selector: ObjectMember,
	): ResourceView<MemberValue<C, G, N>> {
		type S = MemberSchema<C, G, N>;
		const key = checked<C["key"]>(type.key, raw);
		const { member, value } = getMember(type, selector);
		return this.#observe<Static<S>, ResourceView<Static<S>>>(
			async (link, signal) => (await openSelection<C, S>(link, type, key, value, signal, member)).ref,
		).view;
	}

	#observe<T, V extends ResourceView<T> & { isPaused?(): boolean }>(
		start: (link: ObjectLink, signal: AbortSignal) => Promise<V>,
		fallback?: () => V,
	): {
		view: ResourceView<T>;
		current: () => Binding<V> | undefined;
		pending: () => { signal: AbortSignal; ready: Promise<void> } | undefined;
	} {
		const listeners = new ListenerSet();
		let snapshot: ResourceViewSnapshot<T> = loading;
		let active: Binding<V> | undefined;
		let opening: Promise<void> | undefined;
		let stop: AbortController | undefined;
		let detach: (() => void) | undefined;
		function publish(next: typeof snapshot) {
			if (next === snapshot) return;
			snapshot = next;
			for (const listener of listeners.snapshot()) notifyObserver(listener);
		}
		function clear() {
			const prior = active;
			active = undefined;
			opening = undefined;
			const current = stop;
			stop = undefined;
			if (prior?.unsubscribe) notifyObserver(prior.unsubscribe);
			current?.abort(new ObjectUnavailable());
		}
		const bind = (view: V, signal: AbortSignal) => {
			const next: Binding<V> = { view, signal };
			active = next;
			const unsubscribe = view.subscribe(() => {
				if (active === next) publish(view.getSnapshot());
			});
			if (active !== next) return unsubscribe();
			next.unsubscribe = unsubscribe;
			publish(view.getSnapshot());
		};
		const open = () => {
			clear();
			const link = this.#link;
			if (!link) {
				if (this.#opening) return publish(loading);
				if (!fallback || !this.#stop) return publish(unavailable);
				try {
					stop = new AbortController();
					bind(fallback(), stop.signal);
				} catch {
					clear();
					publish(unavailable);
				}
				return;
			}
			stop = new AbortController();
			const { signal } = stop;
			opening = start(link, signal)
				.then(
					(ref) => {
						if (signal.aborted) return;
						bind(ref, signal);
					},
					() => {
						if (!signal.aborted) publish(unavailable);
					},
				)
				.finally(() => {
					if (!signal.aborted) opening = undefined;
				});
			publish(loading);
		};
		function unmount() {
			detach?.();
			detach = undefined;
			clear();
			snapshot = loading;
		}
		return {
			current: () => active,
			pending: () => (!active && opening && stop ? { signal: stop.signal, ready: opening } : undefined),
			view: {
				getSnapshot: () => snapshot,
				subscribe: (listener) => {
					const remove = listeners.subscribe(() => listener(), unmount);
					if (listeners.size === 1) detach = this.#listen(open);
					return remove;
				},
				refresh: async () => {
					if (active && (!this.#link || active.view.isPaused?.() || active.view.getSnapshot().status === "ready"))
						return active.view.refresh();
					if (!opening && listeners.size) open();
					await opening;
				},
			},
		};
	}
}
