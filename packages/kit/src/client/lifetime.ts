import { BACKGROUND_CONTEXT, withAbortSignal, type Context } from "../context/index.ts";
import type { ReadableState } from "../state/derived.ts";
import { ListenerSet, notifyObserver } from "../state/observer.ts";
import type { NativeWatchable } from "../state/watch.ts";
import type { ResourceView, ResourceViewSnapshot } from "./resource-view.ts";

export interface HeldValue<T> {
	readonly value: T;
	release(): void | Promise<void>;
}

export interface LifetimeOptions {
	onError?(error: unknown): void;
}

const loading = Object.freeze({ status: "loading" as const });
const unavailable = Object.freeze({ status: "unavailable" as const });
type Cleanup = () => void | Promise<void>;

function mountedView<T>(
	start: (signal: AbortSignal, publish: (value: ResourceViewSnapshot<T>) => void) => Cleanup | Promise<Cleanup>,
	options: LifetimeOptions,
): ResourceView<T> {
	const listeners = new ListenerSet();
	let current: ResourceViewSnapshot<T> = loading;
	let active: { controller: AbortController; cleanup?: Cleanup } | undefined;
	function stop() {
		const prior = active;
		active = undefined;
		current = loading;
		prior?.controller.abort();
		if (prior?.cleanup) notifyObserver(prior.cleanup, options.onError);
	}
	function open() {
		const session: NonNullable<typeof active> = { controller: new AbortController() };
		active = session;
		const { signal } = session.controller;
		function publish(next: ResourceViewSnapshot<T>) {
			if (active !== session || signal.aborted || next === current) return;
			current = next;
			for (const listener of listeners.snapshot()) notifyObserver(listener, options.onError);
		}
		return Promise.resolve()
			.then(() => {
				signal.throwIfAborted();
				return start(signal, publish);
			})
			.then(
				(cleanup) => {
					if (active === session && !signal.aborted) session.cleanup = cleanup;
					else notifyObserver(cleanup, options.onError);
				},
				(error: unknown) => {
					if (signal.aborted) return;
					publish(unavailable);
					notifyObserver(() => options.onError?.(error));
				},
			);
	}
	return {
		getSnapshot: () => current,
		subscribe(listener) {
			const detach = listeners.subscribe(() => listener(), stop);
			if (listeners.size === 1) void open();
			return detach;
		},
		async refresh() {
			if (!listeners.size) return;
			stop();
			for (const listener of listeners.snapshot()) notifyObserver(listener, options.onError);
			if (listeners.size && !active) await open();
		},
	};
}

/** Acquire only while subscribed. Cancellation returns even a handle granted after the last reader left. */
export function createHeldView<T>(
	acquire: (signal: AbortSignal) => HeldValue<T> | Promise<HeldValue<T>>,
	options: LifetimeOptions = {},
): ResourceView<T> {
	return mountedView(async (signal, publish) => {
		const held = await acquire(signal);
		const release = () => held.release();
		try {
			if (!signal.aborted) publish({ status: "ready", value: held.value });
			return release;
		} catch (error) {
			notifyObserver(release, options.onError);
			throw error;
		}
	}, options);
}

/** Adapt an asynchronous native watch to a mounted, failure-closed view. */
export function createWatchView<T>(
	source: NativeWatchable<T>,
	context: Context = BACKGROUND_CONTEXT,
	options: LifetimeOptions = {},
): ResourceView<T> {
	return mountedView(async (signal, publish) => {
		const watch = await source.watch(withAbortSignal(signal, context));
		if (!signal.aborted) {
			try {
				let initial = true;
				watch.start(async (call) => {
					initial = false;
					if (call.kind === "failed") {
						publish(unavailable);
						notifyObserver(() => options.onError?.(call.error));
					} else publish({ status: "ready", value: call.value });
				});
				if (initial) publish({ status: "ready", value: watch.value });
				void watch.closed.then((end) => {
					publish(unavailable);
					if (end.kind === "failed" || end.kind === "listener_error")
						notifyObserver(() => options.onError?.(end.error));
				});
			} catch (error) {
				await watch.stop();
				throw error;
			}
		}
		return async () => {
			await watch.stop();
		};
	}, options);
}

/** A failed notification invalidates the last known result until the source announces a new value. */
export function permissionState(grant: ReadableState<boolean>): ReadableState<boolean> {
	let failed = false;
	return {
		getSnapshot() {
			try {
				return !failed && grant.getSnapshot() === true;
			} catch {
				return false;
			}
		},
		subscribe(listener) {
			return grant.subscribe(
				() => {
					failed = false;
					listener();
				},
				() => {
					failed = true;
					listener();
				},
			);
		},
	};
}

/** A revoked grant hides the old value before notifying readers and immediately detaches the protected view. */
export function grantedView<T>(grant: ReadableState<boolean>, view: ResourceView<T>): ResourceView<T> {
	const listeners = new ListenerSet();
	let detachGrant: (() => void) | undefined;
	let active: { detach?: () => void } | undefined;
	const { getSnapshot: allowed, subscribe } = permissionState(grant);
	function drop() {
		const prior = active;
		active = undefined;
		prior?.detach?.();
	}
	function notify() {
		for (const listener of listeners.snapshot()) notifyObserver(listener);
	}
	function sync() {
		if (!allowed()) drop();
		else if (!active && listeners.size) {
			const binding: { detach?: () => void } = {};
			active = binding;
			try {
				const detach = view.subscribe(notify);
				if (active === binding) binding.detach = detach;
				else detach();
			} catch (error) {
				drop();
				throw error;
			}
		}
		notify();
	}
	function stop() {
		const detach = detachGrant;
		detachGrant = undefined;
		try {
			detach?.();
		} finally {
			drop();
		}
	}
	return {
		getSnapshot: () => (allowed() ? view.getSnapshot() : unavailable),
		subscribe(listener) {
			const detach = listeners.subscribe(() => listener(), stop);
			if (listeners.size === 1) {
				try {
					detachGrant = subscribe(sync);
					sync();
				} catch (error) {
					listeners.clear();
					throw error;
				}
			}
			return detach;
		},
		async refresh() {
			if (allowed()) await view.refresh();
		},
	};
}
