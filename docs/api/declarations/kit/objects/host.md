# packages/kit/src/objects/host.ts

[API index](../../../README.md)

Source: [`packages/kit/src/objects/host.ts`](../../../../../packages/kit/src/objects/host.ts).

## Symbol `ObjectHost`

Kind: class.

[Source declaration](../../../../../packages/kit/src/objects/host.ts#L100).

```ts
export declare class ObjectHost<Principal> {
	constructor(services: readonly ObjectService<Principal>[], options?: {
		limit?: number;
		onError?: (error: unknown) => void;
	});
	/** Local observation. Choose explicitly which fields of a caller may be shared. */
	presence<C extends ObjectContract, T>(contract: C, key: Static<C["key"]>, project: (principal: Principal) => T): ReadableState<readonly ObjectVisitor<T>[]>;
	/** Notify only clients already holding this identity. They read their own authorized projections. */
	invalidate<C extends ObjectContract>(type: C, key: Static<C["key"]>, member?: ObjectMember): void;
	revoke(matches: (principal: Principal) => boolean): void;
	/** Validate the new selection before switching. Retire handles whose version or identity is no longer served. */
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
| `constructor` | [Source](../../../../../packages/kit/src/objects/host.ts#L108) |
| `presence` | [Source](../../../../../packages/kit/src/objects/host.ts#L131) |
| `invalidate` | [Source](../../../../../packages/kit/src/objects/host.ts#L165) |
| `revoke` | [Source](../../../../../packages/kit/src/objects/host.ts#L168) |
| `replace` | [Source](../../../../../packages/kit/src/objects/host.ts#L172) |
| `prepare` | [Source](../../../../../packages/kit/src/objects/host.ts#L177) |
| `connect` | [Source](../../../../../packages/kit/src/objects/host.ts#L194) |
| `close` | [Source](../../../../../packages/kit/src/objects/host.ts#L549) |

Referenced declarations: [`ObjectContract`](contract.md#symbol-objectcontract), [`ObjectLink`](host.md#symbol-objectlink), [`ObjectMember`](contract.md#symbol-objectmember), [`ObjectService`](service.md#symbol-objectservice), [`ObjectVisitor`](host.md#symbol-objectvisitor), [`ReadableState`](../state/derived.md#symbol-readablestate).

## Symbol `ObjectLink`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/objects/host.ts#L33).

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
| `signal` | [Source](../../../../../packages/kit/src/objects/host.ts#L34) |
| `call` | [Source](../../../../../packages/kit/src/objects/host.ts#L35) |
| `subscribe` | [Source](../../../../../packages/kit/src/objects/host.ts#L36) |
| `close` | [Source](../../../../../packages/kit/src/objects/host.ts#L37) |

Referenced declarations: [`ObjectNotice`](host.md#symbol-objectnotice), [`ObjectRequest`](host.md#symbol-objectrequest).

## Symbol `ObjectNotice`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/host.ts#L27).

```ts
export type ObjectNotice = {
	kind: "changed";
	key: string;
	paused?: boolean;
} | {
	kind: "revoked";
	key: string;
} | {
	kind: "event";
	key: string;
	value: unknown;
};
```

## Symbol `ObjectRequest`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/host.ts#L21).

```ts
export type ObjectRequest = ReferenceRequest | {
	op: "open";
	type: string;
	version: number;
	key: unknown;
} | {
	op: "invoke";
	key: string;
	method: string;
	input: unknown;
} | {
	op: "observe";
	type: string;
	version: number;
	key: unknown;
	member: ObjectMember;
} | {
	op: "listen";
	key: string;
};
```

Referenced declarations: [`ObjectMember`](contract.md#symbol-objectmember), [`ReferenceRequest`](../transport/references.md#symbol-referencerequest).

## Symbol `ObjectVisitor`

Kind: type.

[Source declaration](../../../../../packages/kit/src/objects/host.ts#L87).

```ts
export type ObjectVisitor<T> = {
	readonly connection: string;
	readonly value: T;
};
```
