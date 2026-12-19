# packages/engine-cloudflare/src/conversation-ownership.ts

[API index](../../README.md)

Source: [`packages/engine-cloudflare/src/conversation-ownership.ts`](../../../../packages/engine-cloudflare/src/conversation-ownership.ts).

## Symbol `Admission`

Kind: type.

[Source declaration](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L6).

```ts
type Admission = {
	readonly runId: string;
	readonly pending?: CloudflareWorkflowPayload;
};
```

Referenced declarations: [`CloudflareWorkflowPayload`](workflow-bindings.md#symbol-cloudflareworkflowpayload).

## Symbol `CloudflareOwnership`

Kind: interface.

[Source declaration](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L9).

```ts
export interface CloudflareOwnership {
	accepting(runId: string): Promise<boolean>;
	reserve(runId: string, params: CloudflareWorkflowPayload): Promise<Admission>;
	started(runId: string): Promise<void>;
	seal(runId: string): Promise<readonly Admission[]>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `accepting` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L10) |
| `reserve` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L11) |
| `started` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L12) |
| `seal` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L13) |

Referenced declarations: [`Admission`](conversation-ownership.md#symbol-admission), [`CloudflareWorkflowPayload`](workflow-bindings.md#symbol-cloudflareworkflowpayload).

## Symbol `openCloudflareOwnership`

Kind: function.

[Source declaration](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L62).

```ts
export declare function openCloudflareOwnership(db: SqliteDatabase): Promise<CloudflareOwnership>;
```

Referenced declarations: [`CloudflareOwnership`](conversation-ownership.md#symbol-cloudflareownership), [`SqliteDatabase`](../core/sqlite/database.md#symbol-sqlitedatabase).
