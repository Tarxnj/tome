# packages/kit/src/host/plugins.ts

[API index](../../../README.md)

Source: [`packages/kit/src/host/plugins.ts`](../../../../../packages/kit/src/host/plugins.ts).

## Symbol `NamedContribution`

Kind: type.

[Source declaration](../../../../../packages/kit/src/host/plugins.ts#L6).

```ts
type NamedContribution = {
	readonly name: string;
};
```

## Symbol `PluginDefinition`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/host/plugins.ts#L9).

```ts
export interface PluginDefinition<Context, Request, Transaction = unknown, Principal = Request> {
	readonly name: string;
	readonly apiVersion?: 1;
	readonly version?: string;
	readonly requires?: readonly string[];
	readonly reload?: "live" | "restart";
	readonly agent?: NamedContribution;
	readonly roles?: readonly RoleDefinition[];
	/** Public settings for hosts that accept managed defaults and locks. Never declare credentials here. */
	readonly managedSettings?: Readonly<Record<string, PluginSetting>>;
	start?: (context: Context) => PluginHandlers<Request, Transaction, Principal> | Promise<PluginHandlers<Request, Transaction, Principal>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../../packages/kit/src/host/plugins.ts#L10) |
| `apiVersion` | [Source](../../../../../packages/kit/src/host/plugins.ts#L11) |
| `version` | [Source](../../../../../packages/kit/src/host/plugins.ts#L12) |
| `requires` | [Source](../../../../../packages/kit/src/host/plugins.ts#L13) |
| `reload` | [Source](../../../../../packages/kit/src/host/plugins.ts#L14) |
| `agent` | [Source](../../../../../packages/kit/src/host/plugins.ts#L15) |
| `roles` | [Source](../../../../../packages/kit/src/host/plugins.ts#L16) |
| `managedSettings` | [Source](../../../../../packages/kit/src/host/plugins.ts#L18) |
| `start` | [Source](../../../../../packages/kit/src/host/plugins.ts#L19) |

Referenced declarations: [`NamedContribution`](plugins.md#symbol-namedcontribution), [`PluginHandlers`](plugin-service.md#symbol-pluginhandlers), [`PluginSetting`](../policy/index.md#symbol-pluginsetting), [`RoleDefinition`](roles.md#symbol-roledefinition).

## Symbol `PluginIdentity`

Kind: type.

[Source declaration](../../../../../packages/kit/src/host/plugins.ts#L60).

```ts
type PluginIdentity = Pick<PluginDefinition<unknown, never>, "name" | "version" | "apiVersion" | "requires">;
```

Referenced declarations: [`PluginDefinition`](plugins.md#symbol-plugindefinition).

## Symbol `PluginOptions`

Kind: type.

[Source declaration](../../../../../packages/kit/src/host/plugins.ts#L25).

```ts
export type PluginOptions<Context, Request, Transaction, Agent extends object, Principal = Request> = Omit<PluginDefinition<Context, Request, Transaction, Principal>, "apiVersion" | "agent" | "version"> & {
	readonly version: string;
	readonly agent?: Agent & {
		readonly name?: never;
	};
};
```

Referenced declarations: [`PluginDefinition`](plugins.md#symbol-plugindefinition).

## Symbol `definePlugin`

Kind: function.

[Source declaration](../../../../../packages/kit/src/host/plugins.ts#L42).

```ts
export declare function definePlugin<Context = void, Request = unknown, Transaction = unknown, Agent extends object = Record<string, unknown>, Principal = Request>(options: PluginOptions<Context, Request, Transaction, Agent, Principal>): Omit<PluginOptions<Context, Request, Transaction, Agent, Principal>, "agent"> & {
	readonly apiVersion: 1;
	readonly agent?: Agent & NamedContribution;
};
```

Referenced declarations: [`NamedContribution`](plugins.md#symbol-namedcontribution), [`PluginOptions`](plugins.md#symbol-pluginoptions).

## Symbol `isPluginName`

Kind: function.

[Source declaration](../../../../../packages/kit/src/host/plugins.ts#L33).

```ts
export declare function isPluginName(name: unknown): name is string;
```

## Symbol `isPluginVersion`

Kind: function.

[Source declaration](../../../../../packages/kit/src/host/plugins.ts#L37).

```ts
export declare function isPluginVersion(version: unknown): version is string;
```

## Symbol `pluginStartOrder`

Kind: function.

[Source declaration](../../../../../packages/kit/src/host/plugins.ts#L102).

```ts
export declare function pluginStartOrder<P extends PluginIdentity>(plugins: readonly P[]): P[];
```

Referenced declarations: [`PluginIdentity`](plugins.md#symbol-pluginidentity).

## Symbol `selectPlugins`

Kind: function.

[Source declaration](../../../../../packages/kit/src/host/plugins.ts#L82).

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

[Source declaration](../../../../../packages/kit/src/host/plugins.ts#L62).

```ts
export declare function validatePlugin(plugin: PluginIdentity): void;
```

Referenced declarations: [`PluginIdentity`](plugins.md#symbol-pluginidentity).
