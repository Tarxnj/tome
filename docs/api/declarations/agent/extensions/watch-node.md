# packages/agent/src/extensions/watch-node.ts

[API index](../../../README.md)

Source: [`packages/agent/src/extensions/watch-node.ts`](../../../../../packages/agent/src/extensions/watch-node.ts).

## Symbol `ExtensionWatcher`

Kind: interface.

[Source declaration](../../../../../packages/agent/src/extensions/watch-node.ts#L108).

```ts
export interface ExtensionWatcher<T extends ToolRegistration = ToolRegistration> {
	reload(): Promise<ExtensionReloadResult<T>>;
	managed(): readonly string[];
	close(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `reload` | [Source](../../../../../packages/agent/src/extensions/watch-node.ts#L109) |
| `managed` | [Source](../../../../../packages/agent/src/extensions/watch-node.ts#L110) |
| `close` | [Source](../../../../../packages/agent/src/extensions/watch-node.ts#L111) |

Referenced declarations: [`ExtensionReloadResult`](hot-reload.md#symbol-extensionreloadresult), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `WatchExtensionsOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/extensions/watch-node.ts#L100).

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

[Source declaration](../../../../../packages/agent/src/extensions/watch-node.ts#L34).

```ts
export declare function loadExtensionModule<T extends ToolRegistration = ToolRegistration>(filePath: string, options?: {
	readonly cacheBust?: boolean;
}): Promise<readonly Extension<T>[]>;
```

Referenced declarations: [`Extension`](agent-extension.md#symbol-extension), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `watchExtensionModules`

Kind: function.

[Source declaration](../../../../../packages/agent/src/extensions/watch-node.ts#L114).

```ts
export declare function watchExtensionModules<T extends ToolRegistration = ToolRegistration>(options: WatchExtensionsOptions<T>): Promise<ExtensionWatcher<T>>;
```

Referenced declarations: [`ExtensionWatcher`](watch-node.md#symbol-extensionwatcher), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration), [`WatchExtensionsOptions`](watch-node.md#symbol-watchextensionsoptions).
