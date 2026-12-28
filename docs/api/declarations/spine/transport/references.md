# packages/spine/src/transport/references.ts

[API index](../../../README.md)

Source: [`packages/spine/src/transport/references.ts`](../../../../../packages/spine/src/transport/references.ts).

## Symbol `ForwardOptions`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/transport/references.ts#L20).

```ts
export interface ForwardOptions {
	/** Abort when the connection closes or this grant ends. */
	signal: AbortSignal;
	allow(operation: ReferenceOperation): boolean;
	onReleaseError?(error: unknown): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `signal` | [Source](../../../../../packages/spine/src/transport/references.ts#L22) |
| `allow` | [Source](../../../../../packages/spine/src/transport/references.ts#L23) |
| `onReleaseError` | [Source](../../../../../packages/spine/src/transport/references.ts#L24) |

Referenced declarations: [`ReferenceOperation`](references.md#symbol-referenceoperation).

## Symbol `LiveReference`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/transport/references.ts#L206).

```ts
export interface LiveReference<C extends ResourceContract> extends LiveResource<C> {
	/** Forget cached state immediately, then tell the owner to release its handle. */
	release(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `release` | [Source](../../../../../packages/spine/src/transport/references.ts#L208) |

Referenced declarations: [`LiveResource`](live.md#symbol-liveresource), [`ResourceContract`](resources.md#symbol-resourcecontract).

## Symbol `ReferenceClient`

Kind: type.

[Source declaration](../../../../../packages/spine/src/transport/references.ts#L17).

```ts
type ReferenceClient = Pick<CallClient<ReferenceRequest>, "call">;
```

Referenced declarations: [`CallClient`](calls.md#symbol-callclient), [`ReferenceRequest`](references.md#symbol-referencerequest).

## Symbol `ReferenceHost`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/transport/references.ts#L27).

```ts
export interface ReferenceHost<C extends ResourceContract> {
	/** Publish only resources for this connection. Return undefined when access ends. Authority is checked before invoking the operation and before replying. */
	publish(resolve: (operation: ReferenceOperation, signal: AbortSignal) => Resource<C> | undefined, onRelease?: () => Promise<void>): string;
	/** Give this peer a new key for a dedicated upstream reference. Releasing it ends both handles. */
	forward(client: ReferenceClient, key: string, options: ForwardOptions): string;
	call(request: unknown, signal?: AbortSignal): Promise<unknown>;
	revoke(key: string): void;
	close(): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `publish` | [Source](../../../../../packages/spine/src/transport/references.ts#L29) |
| `forward` | [Source](../../../../../packages/spine/src/transport/references.ts#L34) |
| `call` | [Source](../../../../../packages/spine/src/transport/references.ts#L35) |
| `revoke` | [Source](../../../../../packages/spine/src/transport/references.ts#L36) |
| `close` | [Source](../../../../../packages/spine/src/transport/references.ts#L37) |

Referenced declarations: [`ForwardOptions`](references.md#symbol-forwardoptions), [`ReferenceClient`](references.md#symbol-referenceclient), [`ReferenceOperation`](references.md#symbol-referenceoperation), [`Resource`](resources.md#symbol-resource), [`ResourceContract`](resources.md#symbol-resourcecontract).

## Symbol `ReferenceOperation`

Kind: type.

[Source declaration](../../../../../packages/spine/src/transport/references.ts#L18).

```ts
type ReferenceOperation = "read" | "change";
```

## Symbol `ReferenceRequest`

Kind: type.

[Source declaration](../../../../../packages/spine/src/transport/references.ts#L12).

```ts
export type ReferenceRequest = {
	op: "read";
	key: string;
	after?: string;
	textEdits?: boolean;
} | {
	op: "change";
	key: string;
	input: unknown;
} | {
	op: "release";
	key: string;
};
```

## Symbol `connectReference`

Kind: function.

[Source declaration](../../../../../packages/spine/src/transport/references.ts#L212).

```ts
export declare function connectReference<C extends ResourceContract>(contract: C, key: string, client: ReferenceClient, options?: ResourceViewOptions & {
	signal?: AbortSignal;
}): LiveReference<C>;
```

Referenced declarations: [`LiveReference`](references.md#symbol-livereference), [`ReferenceClient`](references.md#symbol-referenceclient), [`ResourceContract`](resources.md#symbol-resourcecontract), [`ResourceViewOptions`](../client/resource-view.md#symbol-resourceviewoptions).

## Symbol `createReferenceHost`

Kind: function.

[Source declaration](../../../../../packages/spine/src/transport/references.ts#L43).

```ts
export declare function createReferenceHost<C extends ResourceContract>(contract: C, { limit, lifetimeMs, onReleaseError, }?: {
	limit?: number | undefined;
	lifetimeMs?: number | null | undefined;
	onReleaseError?(error: unknown): void;
}): ReferenceHost<C>;
```

Referenced declarations: [`ReferenceHost`](references.md#symbol-referencehost), [`ResourceContract`](resources.md#symbol-resourcecontract).
