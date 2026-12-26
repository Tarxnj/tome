import type { ResourceView, ResourceViewSnapshot } from "./resource-view.ts";

type Subscribe = (notify: () => void) => () => void;
type ExternalStore = <T>(subscribe: Subscribe, read: () => T, server?: () => T) => T;

/** Bind once to the application's React instance. A registry must return a stable snapshot between changes. */
export function bindReact(useSyncExternalStore: ExternalStore) {
	const subscriptions = new WeakMap<object, Subscribe>();
	function useStore<T>(store: { subscribe: Subscribe }, read: () => T) {
		let subscribe = subscriptions.get(store);
		if (!subscribe) {
			subscribe = store.subscribe.bind(store);
			subscriptions.set(store, subscribe);
		}
		return useSyncExternalStore(subscribe, read, read);
	}
	return {
		useResource<T>(view: ResourceView<T>): ResourceViewSnapshot<T> {
			return useStore(view, () => view.getSnapshot());
		},
		useRegistry<T>(registry: { subscribe: Subscribe; snapshot: () => T }): T {
			return useStore(registry, () => registry.snapshot());
		},
	};
}
