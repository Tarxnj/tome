import type * as React from "react";
import type { Context } from "../context/index.ts";
import { memoryState, type ReadableState } from "../state/derived.ts";
import type { NativeWatchable } from "../state/watch.ts";
import {
	permissionState,
	createHeldView,
	createWatchView,
	grantedView,
	type HeldValue,
	type LifetimeOptions,
} from "./lifetime.ts";
import { createTranslator, type MessageBook, type TranslationCatalog } from "./messages.ts";
import type { ResourceView, ResourceViewSnapshot } from "./resource-view.ts";

type Subscribe = (notify: () => void) => () => void;
type ExternalStore = <T>(subscribe: Subscribe, read: () => T, server?: () => T) => T;
export type ReactRuntime = Pick<
	typeof React,
	"useSyncExternalStore" | "useMemo" | "useRef" | "useLayoutEffect" | "useContext" | "createContext"
>;
export interface PageState<T> extends ReadableState<T> {
	set(value: T): void;
}

function snapshotHooks(
	useSyncExternalStore: ExternalStore,
	useSubscribe: (store: { subscribe: Subscribe }) => Subscribe,
) {
	return {
		useSnapshot<T>(source: ReadableState<T>): T {
			const read = () => source.getSnapshot();
			return useSyncExternalStore(useSubscribe(source), read, read);
		},
		useResource<T>(view: ResourceView<T>): ResourceViewSnapshot<T> {
			const read = () => view.getSnapshot();
			return useSyncExternalStore(useSubscribe(view), read, read);
		},
		useRegistry<T>(registry: { subscribe: Subscribe; snapshot: () => T }): T {
			const read = () => registry.snapshot();
			return useSyncExternalStore(useSubscribe(registry), read, read);
		},
	};
}

function isUpdater<T>(value: T | ((old: T) => T)): value is (old: T) => T {
	return typeof value === "function";
}

function cachedSubscriptions() {
	const subscriptions = new WeakMap<object, Subscribe>();
	return (store: { subscribe: Subscribe }): Subscribe => {
		let subscribe = subscriptions.get(store);
		if (!subscribe) {
			subscribe = (notify) => store.subscribe(notify);
			subscriptions.set(store, subscribe);
		}
		return subscribe;
	};
}

/** Bind the minimal snapshot hooks or the full lifecycle hooks to the application's React instance. */
export function bindReact(useSyncExternalStore: ExternalStore): ReturnType<typeof snapshotHooks>;
export function bindReact(react: ReactRuntime, options?: LifetimeOptions): ReturnType<typeof lifecycleHooks>;
export function bindReact(runtime: ExternalStore | ReactRuntime, options: LifetimeOptions = {}) {
	if (typeof runtime === "function") return snapshotHooks(runtime, cachedSubscriptions());
	return lifecycleHooks(runtime, options);
}

function useVersion(react: ReactRuntime, revision: ReadableState<number>) {
	return react.useSyncExternalStore(revision.subscribe, revision.getSnapshot, revision.getSnapshot);
}
function useVersionedSubscription(
	react: ReactRuntime,
	revision: ReadableState<number>,
	store: { subscribe: Subscribe },
) {
	const version = useVersion(react, revision);
	return react.useMemo(() => (notify: () => void) => store.subscribe(notify), [store, version]);
}
function lifecycleHooks(react: ReactRuntime, options: LifetimeOptions) {
	const revision = memoryState(0);
	const hooks = snapshotHooks(react.useSyncExternalStore, useVersionedSubscription.bind(null, react, revision));
	return {
		...hooks,
		/** Call after replacing client code. Mounted hooks reread values and reopen their subscriptions. */
		refresh() {
			revision.set(revision.getSnapshot() + 1);
		},
		createHostContext<T>(name = "tome host") {
			const context = react.createContext<T | undefined>(undefined);
			context.displayName = name;
			return {
				Provider: context.Provider,
				useHost(): T {
					const host = react.useContext(context);
					if (host === undefined) throw new Error(`Missing ${name} provider.`);
					return host;
				},
			};
		},
		useHeld<T>(
			acquire: (signal: AbortSignal) => HeldValue<T> | Promise<HeldValue<T>>,
			dependencies: React.DependencyList,
		) {
			const version = useVersion(react, revision);
			const view = react.useMemo(() => createHeldView(acquire, options), [...dependencies, version]);
			return hooks.useResource(view);
		},
		usePermission(grant: ReadableState<boolean>): boolean {
			const state = react.useMemo(() => permissionState(grant), [grant]);
			return hooks.useSnapshot(state);
		},
		useGranted<T>(grant: ReadableState<boolean>, view: ResourceView<T>): ResourceViewSnapshot<T> {
			const version = useVersion(react, revision);
			const protectedView = react.useMemo(() => grantedView(grant, view), [grant, view, version]);
			return hooks.useResource(protectedView);
		},
		useWatch<T>(source: NativeWatchable<T>, context?: Context): ResourceViewSnapshot<T> {
			const version = useVersion(react, revision);
			const view = react.useMemo(() => createWatchView(source, context, options), [source, context, version]);
			return hooks.useResource(view);
		},
		/** Dependencies identify the subscription owner. The listener follows the last committed render. */
		useSubscription<T>(
			subscribe: (listener: (event: T) => void) => () => void,
			listener: (event: T) => void,
			dependencies: React.DependencyList,
		) {
			const version = useVersion(react, revision);
			const current = react.useRef(listener);
			react.useLayoutEffect(() => {
				current.current = listener;
			});
			react.useLayoutEffect(() => {
				let live = true;
				const stop = subscribe((event) => {
					if (live) current.current(event);
				});
				return () => {
					live = false;
					stop();
				};
			}, [...dependencies, version]);
		},
		useMessages<const M extends MessageBook>(
			catalog: TranslationCatalog<M>,
			locale: ReadableState<string | readonly string[]>,
		) {
			const language = hooks.useSnapshot(locale);
			const version = useVersion(react, revision);
			return react.useMemo(() => createTranslator(catalog, language), [catalog, language, version]);
		},
		/** Keep the state in an account-scoped host to retain drafts across page unmounts. */
		usePageState<T>(state: PageState<T>): readonly [T, (value: T | ((previous: T) => T)) => void] {
			const value = hooks.useSnapshot(state);
			const set = react.useMemo(
				() => (next: T | ((previous: T) => T)) => state.set(isUpdater(next) ? next(state.getSnapshot()) : next),
				[state],
			);
			return [value, set];
		},
	};
}

export {
	createResourceView,
	type ResourceViewSnapshot,
	type ResourceView,
	type ResourceViewOptions,
} from "./resource-view.ts";
export { createHeldView, createWatchView, grantedView, type HeldValue, type LifetimeOptions } from "./lifetime.ts";
