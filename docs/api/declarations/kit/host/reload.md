# packages/kit/src/host/reload.ts

[API index](../../../README.md)

Source: [`packages/kit/src/host/reload.ts`](../../../../../packages/kit/src/host/reload.ts).

## Symbol `PluginReloadError`

Kind: class.

[Source declaration](../../../../../packages/kit/src/host/reload.ts#L12).

```ts
export declare class PluginReloadError extends AggregateError {
	readonly updated: readonly string[];
	readonly failed: readonly {
		readonly plugins: readonly string[];
		readonly cause: unknown;
	}[];
	constructor(updated: readonly string[], failed: PluginReloadError["failed"]);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `updated` | [Source](../../../../../packages/kit/src/host/reload.ts#L13) |
| `failed` | [Source](../../../../../packages/kit/src/host/reload.ts#L14) |
| `constructor` | [Source](../../../../../packages/kit/src/host/reload.ts#L15) |

## Symbol `PluginReloadOptions`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/host/reload.ts#L7).

```ts
export interface PluginReloadOptions {
	readonly atomic?: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `atomic` | [Source](../../../../../packages/kit/src/host/reload.ts#L8) |
