# packages/spine/src/client/react.ts

[API index](../../../README.md)

Source: [`packages/spine/src/client/react.ts`](../../../../../packages/spine/src/client/react.ts).

## Symbol `ExternalStore`

Kind: type.

[Source declaration](../../../../../packages/spine/src/client/react.ts#L4).

```ts
type ExternalStore = <T>(subscribe: Subscribe, read: () => T, server?: () => T) => T;
```

Referenced declarations: [`Subscribe`](react.md#symbol-subscribe).

## Symbol `Subscribe`

Kind: type.

[Source declaration](../../../../../packages/spine/src/client/react.ts#L3).

```ts
type Subscribe = (notify: () => void) => () => void;
```

## Symbol `bindReact`

Kind: function.

[Source declaration](../../../../../packages/spine/src/client/react.ts#L7).

```ts
export declare function bindReact(useSyncExternalStore: ExternalStore): {
	useResource<T>(view: ResourceView<T>): ResourceViewSnapshot<T>;
	useRegistry<T>(registry: {
		subscribe: Subscribe;
		snapshot: () => T;
	}): T;
};
```

Referenced declarations: [`ExternalStore`](react.md#symbol-externalstore), [`ResourceView`](resource-view.md#symbol-resourceview), [`ResourceViewSnapshot`](resource-view.md#symbol-resourceviewsnapshot), [`Subscribe`](react.md#symbol-subscribe).
