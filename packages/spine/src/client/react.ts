import type { ReadableState } from "../state/derived.ts";
import type { ResourceView, ResourceViewSnapshot } from "./resource-view.ts";

type Subscribe = (notify: () => void) => () => void;
type ExternalStore = <T>(subscribe: Subscribe, read: () => T, server?: () => T) => T;

/** Bind once to the application's React instance. A registry must return a stable snapshot between changes. */
export function bindReact(useSyncExternalStore: ExternalStore) {
	const subscriptions = new WeakMap<object, Subscribe>();
	function subscription(store: { subscribe: Subscribe }): Subscribe {
		let subscribe = subscriptions.get(store);
		if (!subscribe) {
			subscribe = store.subscribe.bind(store);
			subscriptions.set(store, subscribe);
		}
		return subscribe;
	}
	return {
		useSnapshot<T>(source: ReadableState<T>): T {
			const read = () => source.getSnapshot();
			return useSyncExternalStore(subscription(source), read, read);
		},
		useResource<T>(view: ResourceView<T>): ResourceViewSnapshot<T> {
			const read = () => view.getSnapshot();
			return useSyncExternalStore(subscription(view), read, read);
		},
		useRegistry<T>(registry: { subscribe: Subscribe; snapshot: () => T }): T {
			const read = () => registry.snapshot();
			return useSyncExternalStore(subscription(registry), read, read);
		},
	};
}
