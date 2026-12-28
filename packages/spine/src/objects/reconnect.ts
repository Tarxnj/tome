import type { Static } from "typebox";
import type { ResourceViewSnapshot } from "../client/resource-view.ts";
import { ListenerSet, notifyObserver } from "../state/observer.ts";
import { checked, type ObjectContract } from "./contract.ts";
import { openObject, type ObjectView } from "./client.ts";
import type { ObjectLink } from "./host.ts";
import { ObjectUnavailable } from "./service.ts";

const loading = Object.freeze({ status: "loading" });
const unavailable = Object.freeze({ status: "unavailable" });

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
		current?.close();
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
		} catch {
			this.#lost();
		}
		return detach;
	};

	/** Create a lazy view. React, terminal and other observers share a lease while mounted. */
	view<C extends ObjectContract>(
		type: C,
		raw: Static<C["key"]>,
		options: { fallback?: () => ObjectView<C> } = {},
	): ObjectView<C> {
		const key = checked<C["key"]>(type.key, raw);
		const listeners = new ListenerSet();
		let snapshot: ResourceViewSnapshot<Static<C["view"]>> = loading;
		type Binding = { view: ObjectView<C>; unsubscribe?: () => void };
		let active: Binding | undefined;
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
			prior?.unsubscribe?.();
			current?.abort();
		}
		const bind = (view: ObjectView<C>) => {
			const next: Binding = { view };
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
				if (!options.fallback || !this.#stop) return publish(unavailable);
				try {
					bind(options.fallback());
				} catch {
					clear();
					publish(unavailable);
				}
				return;
			}
			stop = new AbortController();
			const { signal } = stop;
			opening = openObject(link, type, key, { signal })
				.then(
					(ref) => {
						if (signal.aborted) return;
						bind(ref);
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
			getSnapshot: () => snapshot,
			subscribe: (listener) => {
				const remove = listeners.subscribe(() => listener(), unmount);
				if (listeners.size === 1) detach = this.#listen(open);
				return remove;
			},
			async refresh() {
				if (active && (!stop || active.view.getSnapshot().status === "ready")) return active.view.refresh();
				if (!opening && listeners.size) open();
				await opening;
			},
			async call(method, input) {
				const current = active;
				if (current?.view.getSnapshot().status !== "ready") throw new ObjectUnavailable();
				return current.view.call(method, input).finally(() => {
					if (active !== current) throw new ObjectUnavailable();
				});
			},
		};
	}
}
