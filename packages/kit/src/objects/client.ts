import { Type, type TSchema, type Static } from "typebox";
import { httpLiveTransport, openLiveResource } from "../transport/live.ts";
import type { ResourceView, ResourceViewOptions } from "../client/resource-view.ts";
import { raceWithAbort } from "../platform.ts";
import { closeOnce, detachOnce, ListenerSet, notifyObserver } from "../state/observer.ts";
import { connectReference } from "../transport/references.ts";
import {
	checked,
	getMethod,
	binaryMethod,
	objectCall,
	getMember,
	invocation,
	type ObjectMember,
	objectResource,
	type MethodInput,
	type MethodName,
	type MethodResult,
	type ObjectContract,
} from "./contract.ts";
import type { ObjectLink } from "./host.ts";
import { ObjectUnavailable } from "./service.ts";
import { checkedValue } from "./values.ts";

export interface ObjectView<C extends ObjectContract> extends ResourceView<Static<C["view"]>> {
	call<M extends MethodName<C>>(
		method: M,
		input: MethodInput<C, M>,
		options?: { signal?: AbortSignal },
	): Promise<MethodResult<C, M>>;
}

export interface LiveObject<C extends ObjectContract> extends ObjectView<C> {
	isPaused?(): boolean;
	release(): Promise<void>;
}

function objectView<C extends ObjectContract>(
	contract: C,
	view: ResourceView<Static<C["view"]>> & {
		change(input: { method: string; input: unknown }, signal?: AbortSignal): Promise<unknown>;
	},
	invoke?: (method: string, input: unknown, signal?: AbortSignal) => Promise<unknown>,
): ObjectView<C> {
	return {
		getSnapshot: view.getSnapshot,
		subscribe: view.subscribe,
		refresh: view.refresh,
		async call<M extends MethodName<C>>(method: M, input: MethodInput<C, M>, options?: { signal?: AbortSignal }) {
			const spec = getMethod(contract, method);
			options?.signal?.throwIfAborted();
			const arg = checkedValue(spec.input, input);
			if (!invoke && binaryMethod(spec)) throw new TypeError("Use an object channel for binary methods.");
			const result = invoke
				? await invoke(method, arg, options?.signal)
				: await view.change({ method, input: arg }, options?.signal);
			return checkedValue<C["methods"][M]["result"]>(spec.result, result);
		},
	};
}

export async function acquireObject<C extends ObjectContract>(
	link: ObjectLink,
	contract: C,
	key: Static<C["key"]>,
	signal?: AbortSignal,
	member?: ObjectMember,
) {
	const stop = signal ? AbortSignal.any([signal, link.signal]) : link.signal;
	stop.throwIfAborted();
	const opening = link.call(
		{
			...(member ? { op: "observe" as const, member: getMember(contract, member).member } : { op: "open" as const }),
			type: contract.name,
			version: contract.version,
			key: checked(contract.key, key),
		},
		signal,
	);
	const handle = await raceWithAbort(opening, stop).catch((error) => {
		if (signal?.aborted) {
			// A response may already be in transit. Return that lease instead of dropping its key.
			notifyObserver(async () => {
				const key = await opening;
				if (typeof key === "string" && !link.signal.aborted)
					notifyObserver(
						() => link.call({ op: "release", key }),
						() => link.close(),
					);
			});
		}
		throw error;
	});
	if (typeof handle !== "string" || !handle) throw new ObjectUnavailable();
	return handle;
}

/** If registration fails, the newly acquired lease has no owner. */
export function watchObject(
	link: ObjectLink,
	key: string,
	notify: (kind: "revoked" | "changed", paused: boolean) => void,
	release: () => Promise<unknown>,
) {
	try {
		const detach = link.subscribe((notice) => {
			if (notice.key === key && notice.kind !== "event")
				notify(notice.kind, notice.kind === "changed" && notice.paused === true);
		});
		return detachOnce(() => notifyObserver(detach));
	} catch {
		notifyObserver(release, () => link.close());
		throw new ObjectUnavailable();
	}
}

/** Resolve the initial authorized view and keep it current until release or disconnect. */
export async function openObject<C extends ObjectContract>(
	link: ObjectLink,
	contract: C,
	key: Static<C["key"]>,
	options: { signal?: AbortSignal } = {},
): Promise<LiveObject<C>> {
	const { ref, release, ended, handle } = await openSelection<C, C["view"]>(
		link,
		contract,
		key,
		contract.view,
		options.signal,
	);
	return {
		...objectView(contract, ref, async (method, input, signal) => {
			const current = ended();
			current.throwIfAborted();
			if (ref.getSnapshot().status !== "ready") throw new ObjectUnavailable();
			const stop = signal ? AbortSignal.any([current, signal]) : current;
			try {
				return await raceWithAbort(link.call(objectCall(contract, handle, method, input), stop), stop);
			} finally {
				await raceWithAbort(ref.refresh(), stop);
			}
		}),
		isPaused: ref.isPaused,
		release,
	};
}

export async function openSelection<C extends ObjectContract, S extends TSchema>(
	link: ObjectLink,
	contract: C,
	key: Static<C["key"]>,
	view: S,
	signal?: AbortSignal,
	member?: ObjectMember,
) {
	const handle = await acquireObject(link, contract, key, signal, member);
	const revoked = new AbortController();
	const disconnected = AbortSignal.any([revoked.signal, link.signal]);
	const ref = connectReference({ view, change: invocation, result: Type.Unknown() }, handle, link, {
		signal: disconnected,
	});
	let lifetime = new AbortController();
	let paused = false;
	const listeners = new ListenerSet();
	const unavailable = Object.freeze({ status: "unavailable" });
	const ready = Promise.withResolvers<void>();
	let snapshot = ref.getSnapshot();
	let unsubscribe: (() => void) | undefined;
	function publish() {
		const next = lifetime.signal.aborted || disconnected.aborted ? unavailable : ref.getSnapshot();
		ready.resolve();
		if (snapshot === next) return;
		snapshot = next;
		for (const deliver of listeners.snapshot()) notifyObserver(deliver);
	}
	function subscribe() {
		const current = lifetime.signal;
		const off = ref.subscribe(publish);
		if (current.aborted) off();
		else unsubscribe = off;
	}
	const detach = watchObject(
		link,
		handle,
		(kind, suspended) => {
			if (kind === "revoked") return revoked.abort();
			if (paused === suspended) return void ref.refresh();
			paused = suspended;
			if (paused) {
				lifetime.abort(new ObjectUnavailable());
				unsubscribe?.();
				unsubscribe = undefined;
			} else {
				lifetime = new AbortController();
				subscribe();
			}
			publish();
		},
		ref.release,
	);
	if (!paused && !unsubscribe) subscribe();
	const stop = () => {
		paused = false;
		lifetime.abort(new ObjectUnavailable());
		detach();
		unsubscribe?.();
		publish();
		listeners.clear();
		signal?.removeEventListener("abort", cancel);
	};
	const release = closeOnce(async () => {
		stop();
		disconnected.removeEventListener("abort", stop);
		await ref.release();
	});
	function cancel() {
		notifyObserver(release, () => link.close());
	}
	disconnected.addEventListener("abort", stop, { once: true });
	signal?.addEventListener("abort", cancel, { once: true });
	if (disconnected.aborted) stop();
	else if (signal?.aborted) cancel();
	await ready.promise;
	if (!paused && snapshot.status !== "ready") {
		await release();
		signal?.throwIfAborted();
		throw new ObjectUnavailable();
	}
	return {
		ref: {
			...ref,
			isPaused: () => paused,
			getSnapshot: () => snapshot,
			subscribe(listener: () => void) {
				if (lifetime.signal.aborted && !paused) return () => {};
				return listeners.subscribe(() => listener());
			},
		},
		ended: () => lifetime.signal,
		release,
		handle,
	};
}

/** Subscribe before arming delivery so an event emitted on startup cannot be lost. */
export async function listenObject<C extends ObjectContract>(
	link: ObjectLink,
	contract: C,
	key: Static<C["key"]>,
	name: string,
	emit: (value: unknown) => void,
	revoked: () => void,
	signal: AbortSignal,
	availability?: (available: boolean) => void,
) {
	const member = { kind: "event", name } as const;
	const { value } = getMember(contract, member);
	const handle = await acquireObject(link, contract, key, signal, member);
	let done = false;
	let paused = false;
	let armed = false;
	let detach: (() => void) | undefined;
	const close = () => {
		if (done) return;
		done = true;
		signal.removeEventListener("abort", close);
		link.signal.removeEventListener("abort", lost);
		if (detach) notifyObserver(detach);
		if (!link.signal.aborted)
			notifyObserver(
				() => link.call({ op: "release", key: handle }),
				() => link.close(),
			);
	};
	function lost() {
		if (!done) {
			close();
			revoked();
		}
	}
	try {
		detach = link.subscribe((notice) => {
			if (done || notice.key !== handle) return;
			if (notice.kind === "revoked") return lost();
			if (notice.kind === "changed" && notice.paused !== undefined) {
				paused = notice.paused;
				if (paused || armed) availability?.(!paused);
			}
			if (!paused && notice.kind === "event") notifyObserver(() => emit(checked(value, notice.value)), lost);
		});
		if (done) {
			notifyObserver(detach);
			throw new ObjectUnavailable();
		}
		link.signal.addEventListener("abort", lost, { once: true });
		signal.addEventListener("abort", close, { once: true });
		signal.throwIfAborted();
		link.signal.throwIfAborted();
		await link.call({ op: "listen", key: handle }, signal);
		if (done) throw new ObjectUnavailable();
		armed = true;
		if (!paused) availability?.(true);
		return close;
	} catch {
		close();
		throw new ObjectUnavailable();
	}
}

/** Use a scoped, authenticated endpoint. The first subscription starts reads, the last detach drops the view. */
export function openHttpObject<C extends ObjectContract>(
	contract: C,
	request: (path: string, init?: RequestInit) => Promise<unknown>,
	path: string,
	options?: ResourceViewOptions,
): ObjectView<C> {
	const schema = objectResource(contract);
	const target = `${path + (path.includes("?") ? "&" : "?")}objectVersion=${contract.version}`;
	return objectView(contract, openLiveResource(schema, httpLiveTransport<typeof schema>(request, target), options));
}
