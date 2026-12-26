# packages/agent/src/extensions/watch-node.ts

[API index](../../../README.md)

Source: [`packages/agent/src/extensions/watch-node.ts`](../../../../../packages/agent/src/extensions/watch-node.ts).

## Symbol `ExtensionWatcher`

Kind: interface.

[Source declaration](../../../../../packages/agent/src/extensions/watch-node.ts#L117).

```ts
export interface ExtensionWatcher<T extends ToolRegistration = ToolRegistration> extends ExtensionReloader<T> {
	close(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `close` | [Source](../../../../../packages/agent/src/extensions/watch-node.ts#L118) |

Referenced declarations: [`ExtensionReloader`](hot-reload.md#symbol-extensionreloader), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `WatchExtensionsOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/extensions/watch-node.ts#L109).

```ts
export type WatchExtensionsOptions<T extends ToolRegistration = ToolRegistration> = {
	readonly registry: Registry<T>;
	readonly paths: readonly string[];
	readonly debounceMs?: number;
	readonly onReload?: (result: ExtensionReloadResult<T>) => void;
	readonly onError?: (error: unknown) => void;
};
```

Referenced declarations: [`ExtensionReloadResult`](hot-reload.md#symbol-extensionreloadresult), [`Registry`](agent-extension.md#symbol-registry), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `loadExtensionModule`

Kind: function.

[Source declaration](../../../../../packages/agent/src/extensions/watch-node.ts#L40).

```ts
export declare function loadExtensionModule<T extends ToolRegistration = ToolRegistration>(filePath: string, options?: {
	readonly cacheBust?: boolean;
}): Promise<readonly Extension<T>[]>;
```

Referenced declarations: [`Extension`](agent-extension.md#symbol-extension), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `watchExtensionModules`

Kind: function.

[Source declaration](../../../../../packages/agent/src/extensions/watch-node.ts#L121).

```ts
export declare function watchExtensionModules<T extends ToolRegistration = ToolRegistration>(options: WatchExtensionsOptions<T>): Promise<ExtensionWatcher<T>>;
```

Referenced declarations: [`ExtensionWatcher`](watch-node.md#symbol-extensionwatcher), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration), [`WatchExtensionsOptions`](watch-node.md#symbol-watchextensionsoptions).
