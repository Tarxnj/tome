# packages/agent/src/extensions/hot-reload.ts

[API index](../../../README.md)

Source: [`packages/agent/src/extensions/hot-reload.ts`](../../../../../packages/agent/src/extensions/hot-reload.ts).

## Symbol `ExtensionReloadResult`

Kind: type.

[Source declaration](../../../../../packages/agent/src/extensions/hot-reload.ts#L7).

```ts
export type ExtensionReloadResult<T extends ToolRegistration = ToolRegistration> = {
	readonly version: number;
	readonly installed: readonly string[];
	readonly removed: readonly string[];
	readonly extensions: readonly Extension<T>[];
};
```

Referenced declarations: [`Extension`](agent-extension.md#symbol-extension), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `ExtensionReloader`

Kind: interface.

[Source declaration](../../../../../packages/agent/src/extensions/hot-reload.ts#L25).

```ts
export interface ExtensionReloader<T extends ToolRegistration = ToolRegistration> {
	reload(): Promise<ExtensionReloadResult<T>>;
	managed(): readonly string[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `reload` | [Source](../../../../../packages/agent/src/extensions/hot-reload.ts#L26) |
| `managed` | [Source](../../../../../packages/agent/src/extensions/hot-reload.ts#L27) |

Referenced declarations: [`ExtensionReloadResult`](hot-reload.md#symbol-extensionreloadresult), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `ExtensionReloaderOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/extensions/hot-reload.ts#L15).

```ts
export type ExtensionReloaderOptions<T extends ToolRegistration = ToolRegistration> = {
	readonly registry: Registry<T>;
	/** Prevent new loads and publication of an unfinished load when the host shuts down. */
	readonly signal?: AbortSignal;
	readonly load: () => readonly Extension<T>[] | Promise<readonly Extension<T>[]>;
	readonly onReload?: (result: ExtensionReloadResult<T>) => void;
	readonly onError?: (error: unknown) => void;
};
```

Referenced declarations: [`Extension`](agent-extension.md#symbol-extension), [`ExtensionReloadResult`](hot-reload.md#symbol-extensionreloadresult), [`Registry`](agent-extension.md#symbol-registry), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).

## Symbol `createExtensionReloader`

Kind: function.

[Source declaration](../../../../../packages/agent/src/extensions/hot-reload.ts#L44).

```ts
export declare function createExtensionReloader<T extends ToolRegistration = ToolRegistration>(options: ExtensionReloaderOptions<T>): ExtensionReloader<T>;
```

Referenced declarations: [`ExtensionReloader`](hot-reload.md#symbol-extensionreloader), [`ExtensionReloaderOptions`](hot-reload.md#symbol-extensionreloaderoptions), [`ToolRegistration`](../tools/tool-execution.md#symbol-toolregistration).
