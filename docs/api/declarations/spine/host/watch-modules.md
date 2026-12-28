# packages/spine/src/host/watch-modules.ts

[API index](../../../README.md)

Source: [`packages/spine/src/host/watch-modules.ts`](../../../../../packages/spine/src/host/watch-modules.ts).

## Symbol `ModuleReader`

Kind: type.

[Source declaration](../../../../../packages/spine/src/host/watch-modules.ts#L10).

```ts
type ModuleReader<T> = (path: string, exports: Readonly<Record<string, unknown>>) => T | Promise<T>;
```

## Symbol `ModuleWatcher`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/host/watch-modules.ts#L83).

```ts
export interface ModuleWatcher<R> {
	reload(): Promise<R>;
	close(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `reload` | [Source](../../../../../packages/spine/src/host/watch-modules.ts#L84) |
| `close` | [Source](../../../../../packages/spine/src/host/watch-modules.ts#L85) |

## Symbol `WatchModulesOptions`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/host/watch-modules.ts#L73).

```ts
export interface WatchModulesOptions<T, R> {
	readonly paths: readonly string[];
	readonly signal?: AbortSignal;
	readonly debounceMs?: number;
	readonly read: ModuleReader<T>;
	/** Publish all candidates together. Check the signal before committing an asynchronous change. */
	readonly apply: (items: readonly T[], signal: AbortSignal) => R | Promise<R>;
	readonly onError?: (error: unknown) => void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `paths` | [Source](../../../../../packages/spine/src/host/watch-modules.ts#L74) |
| `signal` | [Source](../../../../../packages/spine/src/host/watch-modules.ts#L75) |
| `debounceMs` | [Source](../../../../../packages/spine/src/host/watch-modules.ts#L76) |
| `read` | [Source](../../../../../packages/spine/src/host/watch-modules.ts#L77) |
| `apply` | [Source](../../../../../packages/spine/src/host/watch-modules.ts#L79) |
| `onError` | [Source](../../../../../packages/spine/src/host/watch-modules.ts#L80) |

Referenced declarations: [`ModuleReader`](watch-modules.md#symbol-modulereader).

## Symbol `loadModule`

Kind: function.

[Source declaration](../../../../../packages/spine/src/host/watch-modules.ts#L13).

```ts
export declare function loadModule<T>(path: string, read: ModuleReader<T>, options?: {
	readonly cacheBust?: boolean;
	readonly signal?: AbortSignal;
}): Promise<T>;
```

Referenced declarations: [`ModuleReader`](watch-modules.md#symbol-modulereader).

## Symbol `watchModules`

Kind: function.

[Source declaration](../../../../../packages/spine/src/host/watch-modules.ts#L89).

```ts
export declare function watchModules<T, R>(options: WatchModulesOptions<T, R>): Promise<ModuleWatcher<R>>;
```

Referenced declarations: [`ModuleWatcher`](watch-modules.md#symbol-modulewatcher), [`WatchModulesOptions`](watch-modules.md#symbol-watchmodulesoptions).
