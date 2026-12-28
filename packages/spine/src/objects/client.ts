import type { Static } from "typebox";
import { httpLiveTransport, openLiveResource } from "../transport/live.ts";
import type { ResourceView, ResourceViewOptions } from "../client/resource-view.ts";
import { raceWithAbort } from "../platform.ts";
import { closeOnce, notifyObserver } from "../state/observer.ts";
import { connectReference } from "../transport/references.ts";
import {
	checked,
	getMethod,
	objectResource,
	type MethodInput,
	type MethodName,
	type MethodResult,
	type ObjectContract,
} from "./contract.ts";
import type { ObjectLink } from "./host.ts";
import { ObjectUnavailable } from "./service.ts";

export interface ObjectView<C extends ObjectContract> extends ResourceView<Static<C["view"]>> {
	call<M extends MethodName<C>>(method: M, input: MethodInput<C, M>): Promise<MethodResult<C, M>>;
}

export interface LiveObject<C extends ObjectContract> extends ObjectView<C> {
	release(): Promise<void>;
}

function objectView<C extends ObjectContract>(
	contract: C,
	view: ResourceView<Static<C["view"]>> & { change(input: { method: string; input: unknown }): Promise<unknown> },
): ObjectView<C> {
	return {
		getSnapshot: view.getSnapshot,
		subscribe: view.subscribe,
		refresh: view.refresh,
		async call<M extends MethodName<C>>(method: M, input: MethodInput<C, M>) {
			const spec = getMethod(contract, method);
			const result = await view.change({ method, input: checked(spec.input, input) });
			return checked<C["methods"][M]["result"]>(spec.result, result);
		},
	};
}

export async function acquireObject<C extends ObjectContract>(
	link: ObjectLink,
	contract: C,
	key: Static<C["key"]>,
	signal?: AbortSignal,
) {
	link.signal.throwIfAborted();
	signal?.throwIfAborted();
	const opening = link.call({
		op: "open",
		type: contract.name,
		version: contract.version,
		key: checked(contract.key, key),
	});
	const handle = await raceWithAbort(opening, signal).catch((error) => {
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
	notify: (kind: "revoked" | "changed") => void,
	release: () => Promise<unknown>,
) {
	try {
		return link.subscribe((notice) => {
			if (notice.key === key) notify(notice.kind);
		});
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
	const { signal } = options;
	const handle = await acquireObject(link, contract, key, signal);
	const revoked = new AbortController();
	const ended = AbortSignal.any([revoked.signal, link.signal]);
	const ref = connectReference(objectResource(contract), handle, link, { signal: ended });
	const detach = watchObject(
		link,
		handle,
		(kind) => {
			if (kind === "revoked") revoked.abort();
			else void ref.refresh();
		},
		ref.release,
	);
	const ready = Promise.withResolvers<void>();
	const unsubscribe = ref.subscribe(() => ready.resolve());
	const stop = () => {
		detach();
		unsubscribe();
		ready.resolve();
		signal?.removeEventListener("abort", cancel);
	};
	const release = closeOnce(async () => {
		stop();
		ended.removeEventListener("abort", stop);
		await ref.release();
	});
	function cancel() {
		notifyObserver(release, () => link.close());
	}
	ended.addEventListener("abort", stop, { once: true });
	signal?.addEventListener("abort", cancel, { once: true });
	if (ended.aborted) stop();
	else if (signal?.aborted) cancel();
	await ready.promise;
	if (ref.getSnapshot().status !== "ready") {
		await release();
		signal?.throwIfAborted();
		throw new ObjectUnavailable();
	}
	return { ...objectView(contract, ref), release };
}

/** Use a scoped, authenticated endpoint. The first subscription starts reads, the last detach drops the view. */
export function openHttpObject<C extends ObjectContract>(
	contract: C,
	request: (path: string, init?: RequestInit) => Promise<unknown>,
	path: string,
	options?: ResourceViewOptions,
): ObjectView<C> {
	const schema = objectResource(contract);
	return objectView(contract, openLiveResource(schema, httpLiveTransport<typeof schema>(request, path), options));
}
