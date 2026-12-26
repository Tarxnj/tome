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

[Source declaration](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L18).

```ts
export interface CloudflareOwnership {
	accepting(runId: string): Promise<boolean>;
	listTasks?(): Promise<readonly CoordinatedTask[]>;
	/** A settled owner can identify an already dispatched turn when retrying an interrupted admission. */
	reserve(runId: string, params: CloudflareWorkflowPayload, settledOwner?: string): Promise<Admission>;
	started(runId: string): Promise<void>;
	/** While termination is pending, reject new children but keep the task visible until a final seal. */
	seal(runId: string, phase?: "terminating"): Promise<readonly Admission[]>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `accepting` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L19) |
| `listTasks` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L20) |
| `reserve` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L22) |
| `started` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L23) |
| `seal` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L25) |

Referenced declarations: [`Admission`](conversation-ownership.md#symbol-admission), [`CloudflareWorkflowPayload`](workflow-bindings.md#symbol-cloudflareworkflowpayload), [`CoordinatedTask`](conversation-ownership.md#symbol-coordinatedtask).

## Symbol `CoordinatedTask`

Kind: interface.

[Source declaration](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L9).

```ts
export interface CoordinatedTask {
	readonly runId: string;
	readonly workflow: string;
	readonly parentRunId?: string;
	readonly parentClosePolicy?: "cancel" | "abandon";
	readonly conversationId?: number;
	readonly closing: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `runId` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L10) |
| `workflow` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L11) |
| `parentRunId` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L12) |
| `parentClosePolicy` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L13) |
| `conversationId` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L14) |
| `closing` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L15) |

## Symbol `openCloudflareOwnership`

Kind: function.

[Source declaration](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L77).

```ts
export declare function openCloudflareOwnership(db: SqliteDatabase): Promise<CloudflareOwnership>;
```

Referenced declarations: [`CloudflareOwnership`](conversation-ownership.md#symbol-cloudflareownership), [`SqliteDatabase`](../spine/sqlite/database.md#symbol-sqlitedatabase).
