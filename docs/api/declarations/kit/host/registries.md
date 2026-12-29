# packages/kit/src/host/registries.ts

[API index](../../../README.md)

Source: [`packages/kit/src/host/registries.ts`](../../../../../packages/kit/src/host/registries.ts).

## Symbol `ContributionRegistries`

Kind: class.

[Source declaration](../../../../../packages/kit/src/host/registries.ts#L101).

```ts
export declare class ContributionRegistries {
	constructor(owners?: readonly RegistryOwner[]);
	read<T>(registry: Registry<T>, read: ReadState): readonly RegistryItem<T>[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/kit/src/host/registries.ts#L103) |
| `read` | [Source](../../../../../packages/kit/src/host/registries.ts#L121) |

Referenced declarations: [`ReadState`](registries.md#symbol-readstate), [`Registry`](registries.md#symbol-registry), [`RegistryItem`](registries.md#symbol-registryitem), [`RegistryOwner`](registries.md#symbol-registryowner).

## Symbol `ReadState`

Kind: type.

[Source declaration](../../../../../packages/kit/src/host/registries.ts#L3).

```ts
type ReadState = <T>(source: ReadableState<T>) => T;
```

Referenced declarations: [`ReadableState`](../state/derived.md#symbol-readablestate).

## Symbol `Registry`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/host/registries.ts#L20).

```ts
export interface Registry<T> {
	readonly name: string;
	readonly version: number;
	item(id: string, value: T): RegistryContribution;
	source(id: string, source: ReadableState<T>): RegistryContribution;
	computed(id: string, compute: (read: ReadState) => T): RegistryContribution;
	/** Validate or adapt a contribution at the reader boundary. */
	read(version: number, value: unknown): T;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../../packages/kit/src/host/registries.ts#L21) |
| `version` | [Source](../../../../../packages/kit/src/host/registries.ts#L22) |
| `item` | [Source](../../../../../packages/kit/src/host/registries.ts#L23) |
| `source` | [Source](../../../../../packages/kit/src/host/registries.ts#L24) |
| `computed` | [Source](../../../../../packages/kit/src/host/registries.ts#L25) |
| `read` | [Source](../../../../../packages/kit/src/host/registries.ts#L27) |

Referenced declarations: [`ReadState`](registries.md#symbol-readstate), [`ReadableState`](../state/derived.md#symbol-readablestate), [`RegistryContribution`](registries.md#symbol-registrycontribution).

## Symbol `RegistryContribution`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/host/registries.ts#L13).

```ts
export interface RegistryContribution {
	readonly registry: string;
	readonly version: number;
	readonly id: string;
	readonly source: ReadableState<unknown>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `registry` | [Source](../../../../../packages/kit/src/host/registries.ts#L14) |
| `version` | [Source](../../../../../packages/kit/src/host/registries.ts#L15) |
| `id` | [Source](../../../../../packages/kit/src/host/registries.ts#L16) |
| `source` | [Source](../../../../../packages/kit/src/host/registries.ts#L17) |

Referenced declarations: [`ReadableState`](../state/derived.md#symbol-readablestate).

## Symbol `RegistryItem`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/host/registries.ts#L30).

```ts
export interface RegistryItem<T> {
	readonly plugin: string;
	readonly revision: number;
	readonly id: string;
	readonly value: T;
	/** Keep the producing revision alive during an invocation. Retired handles reject new work. */
	invoke<R>(use: (value: T) => R | Promise<R>): Promise<R>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `plugin` | [Source](../../../../../packages/kit/src/host/registries.ts#L31) |
| `revision` | [Source](../../../../../packages/kit/src/host/registries.ts#L32) |
| `id` | [Source](../../../../../packages/kit/src/host/registries.ts#L33) |
| `value` | [Source](../../../../../packages/kit/src/host/registries.ts#L34) |
| `invoke` | [Source](../../../../../packages/kit/src/host/registries.ts#L36) |

## Symbol `RegistryOptions`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/host/registries.ts#L6).

```ts
export interface RegistryOptions<T> {
	readonly version: number;
	readonly parse: (value: unknown) => T;
	readonly adapters?: Readonly<Record<number, (value: unknown) => T>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `version` | [Source](../../../../../packages/kit/src/host/registries.ts#L7) |
| `parse` | [Source](../../../../../packages/kit/src/host/registries.ts#L8) |
| `adapters` | [Source](../../../../../packages/kit/src/host/registries.ts#L9) |

## Symbol `RegistryOwner`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/host/registries.ts#L91).

```ts
export interface RegistryOwner {
	readonly plugin: string;
	readonly revision: number;
	/** An unchanged service already validated its sources when it first joined the selection. */
	readonly retained?: boolean;
	readonly contributions: readonly RegistryContribution[];
	invoke<T>(use: () => T | Promise<T>): Promise<T>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `plugin` | [Source](../../../../../packages/kit/src/host/registries.ts#L92) |
| `revision` | [Source](../../../../../packages/kit/src/host/registries.ts#L93) |
| `retained` | [Source](../../../../../packages/kit/src/host/registries.ts#L95) |
| `contributions` | [Source](../../../../../packages/kit/src/host/registries.ts#L96) |
| `invoke` | [Source](../../../../../packages/kit/src/host/registries.ts#L97) |

Referenced declarations: [`RegistryContribution`](registries.md#symbol-registrycontribution).

## Symbol `RegistryUnavailable`

Kind: class.

[Source declaration](../../../../../packages/kit/src/host/registries.ts#L39).

```ts
export declare class RegistryUnavailable extends Error {
	constructor();
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/kit/src/host/registries.ts#L40) |

## Symbol `defineRegistry`

Kind: function.

[Source declaration](../../../../../packages/kit/src/host/registries.ts#L54).

```ts
export declare function defineRegistry<T>(name: string, options: RegistryOptions<T>): Registry<T>;
```

Referenced declarations: [`Registry`](registries.md#symbol-registry), [`RegistryOptions`](registries.md#symbol-registryoptions).
