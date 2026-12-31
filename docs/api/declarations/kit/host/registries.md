# packages/kit/src/host/registries.ts

[API index](../../../README.md)

Source: [`packages/kit/src/host/registries.ts`](../../../../../packages/kit/src/host/registries.ts).

## Symbol `ContributionError`

Kind: class.

[Source declaration](../../../../../packages/kit/src/host/registries.ts#L70).

```ts
export declare class ContributionError extends TypeError {
	readonly diagnostic: RegistryDiagnostic | RegistrationDiagnostic;
	constructor(diagnostic: RegistryDiagnostic | RegistrationDiagnostic);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `diagnostic` | [Source](../../../../../packages/kit/src/host/registries.ts#L71) |
| `constructor` | [Source](../../../../../packages/kit/src/host/registries.ts#L72) |

Referenced declarations: [`RegistrationDiagnostic`](registries.md#symbol-registrationdiagnostic), [`RegistryDiagnostic`](registries.md#symbol-registrydiagnostic).

## Symbol `ContributionKey`

Kind: type.

[Source declaration](../../../../../packages/kit/src/host/registries.ts#L39).

```ts
type ContributionKey = {
	readonly plugin: string;
	readonly id: string;
};
```

## Symbol `ContributionRegistries`

Kind: class.

[Source declaration](../../../../../packages/kit/src/host/registries.ts#L163).

```ts
export declare class ContributionRegistries {
	constructor(owners?: readonly RegistryOwner[]);
	read<T>(registry: Registry<T>, read: ReadState): readonly RegistryItem<T>[];
	/** Collect optional entries independently. Each reader caches its own conversions by producer and input. */
	static report<T>(selection: ReadableState<ContributionRegistries>, registry: Registry<T>, { consumer, required }: RegistryReader): ReadableState<RegistryReport<T>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/kit/src/host/registries.ts#L165) |
| `read` | [Source](../../../../../packages/kit/src/host/registries.ts#L198) |
| `report` | [Source](../../../../../packages/kit/src/host/registries.ts#L207) |

Referenced declarations: [`ReadState`](registries.md#symbol-readstate), [`ReadableState`](../state/derived.md#symbol-readablestate), [`Registry`](registries.md#symbol-registry), [`RegistryItem`](registries.md#symbol-registryitem), [`RegistryOwner`](registries.md#symbol-registryowner), [`RegistryReader`](registries.md#symbol-registryreader), [`RegistryReport`](registries.md#symbol-registryreport).

## Symbol `ReadState`

Kind: type.

[Source declaration](../../../../../packages/kit/src/host/registries.ts#L3).

```ts
type ReadState = <T>(source: ReadableState<T>) => T;
```

Referenced declarations: [`ReadableState`](../state/derived.md#symbol-readablestate).

## Symbol `RegistrationDiagnostic`

Kind: type.

[Source declaration](../../../../../packages/kit/src/host/registries.ts#L61).

```ts
type RegistrationDiagnostic = ContributionKey & {
	readonly kind: "registration";
	readonly revision: number;
} & ({
	readonly registry: string;
	readonly version: number;
	readonly reason: "source" | "duplicate";
} | {
	readonly catalog: string;
	readonly reason: "schema" | "duplicate" | "value";
});
```

Referenced declarations: [`ContributionKey`](registries.md#symbol-contributionkey).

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

## Symbol `RegistryDiagnostic`

Kind: type.

[Source declaration](../../../../../packages/kit/src/host/registries.ts#L47).

```ts
export type RegistryDiagnostic = ContributionKey & {
	readonly registry: string;
	readonly consumer: string;
	readonly readerVersion: number;
} & ({
	readonly kind: "missing";
} | {
	readonly kind: "source" | "unsupported" | "conversion";
	readonly version: number;
	readonly revision: number;
});
```

Referenced declarations: [`ContributionKey`](registries.md#symbol-contributionkey).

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

[Source declaration](../../../../../packages/kit/src/host/registries.ts#L143).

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
| `plugin` | [Source](../../../../../packages/kit/src/host/registries.ts#L144) |
| `revision` | [Source](../../../../../packages/kit/src/host/registries.ts#L145) |
| `retained` | [Source](../../../../../packages/kit/src/host/registries.ts#L147) |
| `contributions` | [Source](../../../../../packages/kit/src/host/registries.ts#L148) |
| `invoke` | [Source](../../../../../packages/kit/src/host/registries.ts#L149) |

Referenced declarations: [`RegistryContribution`](registries.md#symbol-registrycontribution).

## Symbol `RegistryReader`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/host/registries.ts#L41).

```ts
export interface RegistryReader {
	readonly consumer: string;
	/** Each required ID must still belong to the named provider. */
	readonly required?: readonly ContributionKey[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `consumer` | [Source](../../../../../packages/kit/src/host/registries.ts#L42) |
| `required` | [Source](../../../../../packages/kit/src/host/registries.ts#L44) |

Referenced declarations: [`ContributionKey`](registries.md#symbol-contributionkey).

## Symbol `RegistryReport`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/host/registries.ts#L56).

```ts
export interface RegistryReport<T> {
	readonly items: readonly RegistryItem<T>[];
	readonly diagnostics: readonly RegistryDiagnostic[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `items` | [Source](../../../../../packages/kit/src/host/registries.ts#L57) |
| `diagnostics` | [Source](../../../../../packages/kit/src/host/registries.ts#L58) |

Referenced declarations: [`RegistryDiagnostic`](registries.md#symbol-registrydiagnostic), [`RegistryItem`](registries.md#symbol-registryitem).

## Symbol `RegistryUnavailable`

Kind: class.

[Source declaration](../../../../../packages/kit/src/host/registries.ts#L90).

```ts
export declare class RegistryUnavailable extends Error {
	constructor();
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/kit/src/host/registries.ts#L91) |

## Symbol `defineRegistry`

Kind: function.

[Source declaration](../../../../../packages/kit/src/host/registries.ts#L105).

```ts
export declare function defineRegistry<T>(name: string, options: RegistryOptions<T>): Registry<T>;
```

Referenced declarations: [`Registry`](registries.md#symbol-registry), [`RegistryOptions`](registries.md#symbol-registryoptions).
