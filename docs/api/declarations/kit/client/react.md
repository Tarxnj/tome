# packages/kit/src/client/react.ts

[API index](../../../README.md)

Source: [`packages/kit/src/client/react.ts`](../../../../../packages/kit/src/client/react.ts).

## Symbol `ExternalStore`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/react.ts#L17).

```ts
type ExternalStore = <T>(subscribe: Subscribe, read: () => T, server?: () => T) => T;
```

Referenced declarations: [`Subscribe`](react.md#symbol-subscribe).

## Symbol `PageState`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/client/react.ts#L22).

```ts
export interface PageState<T> extends ReadableState<T> {
	set(value: T): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `set` | [Source](../../../../../packages/kit/src/client/react.ts#L23) |

Referenced declarations: [`ReadableState`](../state/derived.md#symbol-readablestate).

## Symbol `ReactRuntime`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/react.ts#L18).

```ts
export type ReactRuntime = Pick<typeof React, "useSyncExternalStore" | "useMemo" | "useRef" | "useLayoutEffect" | "useContext" | "createContext">;
```

## Symbol `Subscribe`

Kind: type.

[Source declaration](../../../../../packages/kit/src/client/react.ts#L16).

```ts
type Subscribe = (notify: () => void) => () => void;
```

## Symbol `bindReact`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/react.ts#L63).

```ts
export declare function bindReact(useSyncExternalStore: ExternalStore): ReturnType<typeof snapshotHooks>;

export declare function bindReact(react: ReactRuntime, options?: LifetimeOptions): ReturnType<typeof lifecycleHooks>;
```

Referenced declarations: [`ExternalStore`](react.md#symbol-externalstore), [`LifetimeOptions`](lifetime.md#symbol-lifetimeoptions), [`ReactRuntime`](react.md#symbol-reactruntime), [`lifecycleHooks`](react.md#symbol-lifecyclehooks), [`snapshotHooks`](react.md#symbol-snapshothooks).

## Symbol `lifecycleHooks`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/react.ts#L81).

```ts
declare function lifecycleHooks(react: ReactRuntime, options: LifetimeOptions): {
	useSnapshot<T>(source: ReadableState<T>): T;
	useResource<T>(view: ResourceView<T>): ResourceViewSnapshot<T>;
	useRegistry<T>(registry: {
		subscribe: Subscribe;
		snapshot: () => T;
	}): T;
	/** Call after replacing client code. Mounted hooks reread values and reopen their subscriptions. */
	refresh(): void;
	createHostContext<T>(name?: string): {
		Provider: React.Provider<T | undefined>;
		useHost(): T;
	};
	useHeld<T>(acquire: (signal: AbortSignal) => HeldValue<T> | Promise<HeldValue<T>>, dependencies: React.DependencyList): ResourceViewSnapshot<T>;
	usePermission(grant: ReadableState<boolean>): boolean;
	useGranted<T>(grant: ReadableState<boolean>, view: ResourceView<T>): ResourceViewSnapshot<T>;
	useWatch<T>(source: NativeWatchable<T>, context?: Context): ResourceViewSnapshot<T>;
	/** Dependencies identify the subscription owner. The listener follows the last committed render. */
	useSubscription<T>(subscribe: (listener: (event: T) => void) => () => void, listener: (event: T) => void, dependencies: React.DependencyList): void;
	useMessages<const M extends MessageBook>(catalog: TranslationCatalog<M>, locale: ReadableState<string | readonly string[]>): import("./messages.ts").Translator<M>;
	/** Keep the state in an account-scoped host to retain drafts across page unmounts. */
	usePageState<T>(state: PageState<T>): readonly [T, (value: T | ((previous: T) => T)) => void];
};
```

Referenced declarations: [`Context`](../context/index.md#symbol-context), [`HeldValue`](lifetime.md#symbol-heldvalue), [`LifetimeOptions`](lifetime.md#symbol-lifetimeoptions), [`MessageBook`](messages.md#symbol-messagebook), [`NativeWatchable`](../state/watch.md#symbol-nativewatchable), [`PageState`](react.md#symbol-pagestate), [`ReactRuntime`](react.md#symbol-reactruntime), [`ReadableState`](../state/derived.md#symbol-readablestate), [`ResourceView`](resource-view.md#symbol-resourceview), [`ResourceViewSnapshot`](resource-view.md#symbol-resourceviewsnapshot), [`Subscribe`](react.md#symbol-subscribe), [`TranslationCatalog`](messages.md#symbol-translationcatalog), [`Translator`](messages.md#symbol-translator).

## Symbol `snapshotHooks`

Kind: function.

[Source declaration](../../../../../packages/kit/src/client/react.ts#L26).

```ts
declare function snapshotHooks(useSyncExternalStore: ExternalStore, useSubscribe: (store: {
	subscribe: Subscribe;
}) => Subscribe): {
	useSnapshot<T>(source: ReadableState<T>): T;
	useResource<T>(view: ResourceView<T>): ResourceViewSnapshot<T>;
	useRegistry<T>(registry: {
		subscribe: Subscribe;
		snapshot: () => T;
	}): T;
};
```

Referenced declarations: [`ExternalStore`](react.md#symbol-externalstore), [`ReadableState`](../state/derived.md#symbol-readablestate), [`ResourceView`](resource-view.md#symbol-resourceview), [`ResourceViewSnapshot`](resource-view.md#symbol-resourceviewsnapshot), [`Subscribe`](react.md#symbol-subscribe).
