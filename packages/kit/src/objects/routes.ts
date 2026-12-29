import type { Static } from "typebox";
import { raceWithAbort } from "../platform.ts";
import { detachOnce, ListenerSet, notifyObserver } from "../state/observer.ts";
import type { ObjectContract } from "./contract.ts";
import type { ObjectLink } from "./host.ts";
import { forwardObject, type ForwardObjectOptions } from "./forward.ts";
import { ObjectUnavailable, type ObjectContext } from "./service.ts";

export type ConnectObjectHost<P> = (access: {
	readonly principal: P;
	readonly kind: string;
	readonly address: string;
	readonly signal: AbortSignal;
}) => ObjectLink | Promise<ObjectLink>;

export interface ObjectRoute<C extends ObjectContract, P> extends Omit<ForwardObjectOptions<C, P>, "resolve"> {
	/** Recheck admission and open a fresh link for mounted subscribers after a controlled pause. */
	readonly refreshOnResume?: boolean;
	address(access: ObjectContext<C, P>): string | Promise<string>;
	key?(access: ObjectContext<C, P>): Static<C["key"]>;
}

class Destination<P> {
	readonly suspending = new ListenerSet();
	readonly waiting = new ListenerSet<[boolean]>();
	readonly connect: ConnectObjectHost<P>;
	stop = new AbortController();
	pauses = 0;

	constructor(connect: ConnectObjectHost<P>) {
		this.connect = connect;
	}

	settle(available: boolean) {
		if (available) this.stop = new AbortController();
		else this.stop.abort(new ObjectUnavailable());
		for (const wake of this.waiting.snapshot()) notifyObserver(() => wake(available));
	}
}

function routeId(kind: string, address: string) {
	if (
		typeof kind !== "string" ||
		!/^[a-zA-Z][a-zA-Z0-9._-]{0,127}$/.test(kind) ||
		typeof address !== "string" ||
		!address.trim() ||
		address.length > 1024 ||
		address.includes("\0")
	)
		throw new TypeError("Invalid object address.");
	return JSON.stringify([kind, address]);
}

/** Only authenticated, explicitly registered destinations can receive calls. Each activation owns its own link. */
export class ObjectRoutes<P> {
	readonly #hosts = new Map<string, Destination<P>>();
	#closed = false;
	register(kind: string, address: string, connect: ConnectObjectHost<P>) {
		const id = routeId(kind, address);
		if (this.#closed || this.#hosts.has(id)) throw new Error("Object address unavailable.");
		const target = new Destination(connect);
		this.#hosts.set(id, target);
		return () => {
			if (this.#hosts.get(id) !== target) return;
			this.#hosts.delete(id);
			target.settle(false);
		};
	}

	/** Close this address's links until every caller releases its pause. A fresh read can reconnect. */
	pause(kind: string, address: string) {
		const id = routeId(kind, address);
		const target = this.#hosts.get(id);
		if (this.#closed || !target) throw new ObjectUnavailable();
		if (++target.pauses === 1) {
			for (const suspend of target.suspending.snapshot()) notifyObserver(suspend);
			target.stop.abort(new ObjectUnavailable());
		}
		return detachOnce(() => {
			target.pauses--;
			if (!target.pauses && this.#hosts.get(id) === target) target.settle(true);
		});
	}

	route<C extends ObjectContract>(contract: C, options: ObjectRoute<C, P>) {
		const kind = contract.host;
		if (!kind) throw new TypeError("Declare the object host kind before routing.");
		return forwardObject<C, P>(contract, {
			...options,
			resolve: async (access) => {
				const address = await raceWithAbort(Promise.resolve(options.address(access)), access.signal);
				const target = this.#hosts.get(routeId(kind, address));
				if (!target || target.pauses) throw new ObjectUnavailable();
				const key = options.key ? options.key(access) : access.key;
				const signal = AbortSignal.any([target.stop.signal, access.signal]);
				signal.throwIfAborted();
				const suspend = access.suspend;
				if (options.refreshOnResume && suspend) {
					const detach = target.suspending.subscribe(() => suspend((resume) => target.waiting.subscribe(resume)));
					signal.addEventListener("abort", detach, { once: true });
				}
				const opening = Promise.resolve(
					target.connect({ principal: access.principal, kind, address, signal }),
				).then((link) => {
					if (signal.aborted) {
						link.close();
						throw new ObjectUnavailable();
					}
					const close = () => notifyObserver(() => link.close());
					signal.addEventListener("abort", close, { once: true });
					return link;
				});
				return { key, link: await raceWithAbort(opening, signal) };
			},
		});
	}

	close() {
		this.#closed = true;
		for (const target of this.#hosts.values()) target.settle(false);
		this.#hosts.clear();
	}
}
