# packages/spine/src/host/plugins.ts

[API index](../../../README.md)

Source: [`packages/spine/src/host/plugins.ts`](../../../../../packages/spine/src/host/plugins.ts).

## Symbol `NamedContribution`

Kind: type.

[Source declaration](../../../../../packages/spine/src/host/plugins.ts#L3).

```ts
type NamedContribution = {
	readonly name: string;
};
```

## Symbol `PluginDefinition`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/host/plugins.ts#L6).

```ts
export interface PluginDefinition<Context, Request, Transaction = unknown> {
	readonly name: string;
	readonly apiVersion?: 1;
	readonly version?: string;
	readonly requires?: readonly string[];
	readonly reload?: "live" | "restart";
	readonly agent?: NamedContribution;
	start?: (context: Context) => PluginHandlers<Request, Transaction> | Promise<PluginHandlers<Request, Transaction>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../../packages/spine/src/host/plugins.ts#L7) |
| `apiVersion` | [Source](../../../../../packages/spine/src/host/plugins.ts#L8) |
| `version` | [Source](../../../../../packages/spine/src/host/plugins.ts#L9) |
| `requires` | [Source](../../../../../packages/spine/src/host/plugins.ts#L10) |
| `reload` | [Source](../../../../../packages/spine/src/host/plugins.ts#L11) |
| `agent` | [Source](../../../../../packages/spine/src/host/plugins.ts#L12) |
| `start` | [Source](../../../../../packages/spine/src/host/plugins.ts#L13) |

Referenced declarations: [`NamedContribution`](plugins.md#symbol-namedcontribution), [`PluginHandlers`](plugin-service.md#symbol-pluginhandlers).

## Symbol `PluginIdentity`

Kind: type.

[Source declaration](../../../../../packages/spine/src/host/plugins.ts#L51).

```ts
type PluginIdentity = Pick<PluginDefinition<unknown, never>, "name" | "version" | "apiVersion" | "requires">;
```

Referenced declarations: [`PluginDefinition`](plugins.md#symbol-plugindefinition).

## Symbol `PluginOptions`

Kind: type.

[Source declaration](../../../../../packages/spine/src/host/plugins.ts#L17).

```ts
export type PluginOptions<Context, Request, Transaction, Agent extends object> = Omit<PluginDefinition<Context, Request, Transaction>, "apiVersion" | "agent" | "version"> & {
	readonly version: string;
	readonly agent?: Agent & {
		readonly name?: never;
	};
};
```

Referenced declarations: [`PluginDefinition`](plugins.md#symbol-plugindefinition).

## Symbol `definePlugin`

Kind: function.

[Source declaration](../../../../../packages/spine/src/host/plugins.ts#L34).

```ts
export declare function definePlugin<Context = void, Request = unknown, Transaction = unknown, Agent extends object = Record<string, unknown>>(options: PluginOptions<Context, Request, Transaction, Agent>): Omit<PluginOptions<Context, Request, Transaction, Agent>, "agent"> & {
	readonly apiVersion: 1;
	readonly agent?: Agent & NamedContribution;
};
```

Referenced declarations: [`NamedContribution`](plugins.md#symbol-namedcontribution), [`PluginOptions`](plugins.md#symbol-pluginoptions).

## Symbol `isPluginName`

Kind: function.

[Source declaration](../../../../../packages/spine/src/host/plugins.ts#L25).

```ts
export declare function isPluginName(name: unknown): name is string;
```

## Symbol `isPluginVersion`

Kind: function.

[Source declaration](../../../../../packages/spine/src/host/plugins.ts#L29).

```ts
export declare function isPluginVersion(version: unknown): version is string;
```

## Symbol `pluginStartOrder`

Kind: function.

[Source declaration](../../../../../packages/spine/src/host/plugins.ts#L93).

```ts
export declare function pluginStartOrder<P extends PluginIdentity>(plugins: readonly P[]): P[];
```

Referenced declarations: [`PluginIdentity`](plugins.md#symbol-pluginidentity).

## Symbol `selectPlugins`

Kind: function.

[Source declaration](../../../../../packages/spine/src/host/plugins.ts#L73).

```ts
export declare function selectPlugins<P extends PluginIdentity>(defaults: readonly P[], overrides?: readonly P[], disabled?: readonly string[]): {
	active: P[];
	disabled: P[];
	builtins: Set<string>;
};
```

Referenced declarations: [`PluginIdentity`](plugins.md#symbol-pluginidentity).

## Symbol `validatePlugin`

Kind: function.

[Source declaration](../../../../../packages/spine/src/host/plugins.ts#L53).

```ts
export declare function validatePlugin(plugin: PluginIdentity): void;
```

Referenced declarations: [`PluginIdentity`](plugins.md#symbol-pluginidentity).
