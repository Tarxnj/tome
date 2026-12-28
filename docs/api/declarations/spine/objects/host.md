# packages/spine/src/objects/host.ts

[API index](../../../README.md)

Source: [`packages/spine/src/objects/host.ts`](../../../../../packages/spine/src/objects/host.ts).

## Symbol `ObjectHost`

Kind: class.

[Source declaration](../../../../../packages/spine/src/objects/host.ts#L56).

```ts
export declare class ObjectHost<Principal> {
	constructor(services: readonly ObjectService<Principal>[], options?: {
		limit?: number;
		onError?: (error: unknown) => void;
	});
	/** Local observation. Choose explicitly which fields of a caller may be shared. */
	presence<C extends ObjectContract, T>(contract: C, key: Static<C["key"]>, project: (principal: Principal) => T): ReadableState<readonly ObjectVisitor<T>[]>;
	/** Notify only clients already holding this identity. They read their own authorized projections. */
	invalidate<C extends ObjectContract>(type: C, key: Static<C["key"]>): void;
	revoke(matches: (principal: Principal) => boolean): void;
	/** Validate a complete selection before switching. A removed or version-changed type revokes old handles. */
	replace(services: readonly ObjectService<Principal>[]): Promise<void>;
	/** Validate before updating related services. Publish synchronously once, then await cleanup. */
	prepare(services: readonly ObjectService<Principal>[]): () => Promise<void>;
	connect(principal: Principal, options?: {
		signal?: AbortSignal;
	}): ObjectLink;
	readonly close: () => Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/spine/src/objects/host.ts#L64) |
| `presence` | [Source](../../../../../packages/spine/src/objects/host.ts#L87) |
| `invalidate` | [Source](../../../../../packages/spine/src/objects/host.ts#L118) |
| `revoke` | [Source](../../../../../packages/spine/src/objects/host.ts#L121) |
| `replace` | [Source](../../../../../packages/spine/src/objects/host.ts#L125) |
| `prepare` | [Source](../../../../../packages/spine/src/objects/host.ts#L130) |
| `connect` | [Source](../../../../../packages/spine/src/objects/host.ts#L147) |
| `close` | [Source](../../../../../packages/spine/src/objects/host.ts#L316) |

Referenced declarations: [`ObjectContract`](contract.md#symbol-objectcontract), [`ObjectLink`](host.md#symbol-objectlink), [`ObjectService`](service.md#symbol-objectservice), [`ObjectVisitor`](host.md#symbol-objectvisitor), [`ReadableState`](../state/derived.md#symbol-readablestate).

## Symbol `ObjectLink`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/objects/host.ts#L15).

```ts
export interface ObjectLink {
	readonly signal: AbortSignal;
	call(request: ObjectRequest, signal?: AbortSignal): Promise<unknown>;
	subscribe(listener: (notice: ObjectNotice) => void): () => void;
	close(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `signal` | [Source](../../../../../packages/spine/src/objects/host.ts#L16) |
| `call` | [Source](../../../../../packages/spine/src/objects/host.ts#L17) |
| `subscribe` | [Source](../../../../../packages/spine/src/objects/host.ts#L18) |
| `close` | [Source](../../../../../packages/spine/src/objects/host.ts#L19) |

Referenced declarations: [`ObjectNotice`](host.md#symbol-objectnotice), [`ObjectRequest`](host.md#symbol-objectrequest).

## Symbol `ObjectNotice`

Kind: type.

[Source declaration](../../../../../packages/spine/src/objects/host.ts#L12).

```ts
export type ObjectNotice = {
	kind: "changed" | "revoked";
	key: string;
};
```

## Symbol `ObjectRequest`

Kind: type.

[Source declaration](../../../../../packages/spine/src/objects/host.ts#L11).

```ts
export type ObjectRequest = ReferenceRequest | {
	op: "open";
	type: string;
	version: number;
	key: unknown;
};
```

Referenced declarations: [`ReferenceRequest`](../transport/references.md#symbol-referencerequest).

## Symbol `ObjectVisitor`

Kind: type.

[Source declaration](../../../../../packages/spine/src/objects/host.ts#L43).

```ts
export type ObjectVisitor<T> = {
	readonly connection: string;
	readonly value: T;
};
```
