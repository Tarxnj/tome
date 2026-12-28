# packages/engine-cloudflare/src/conversation-ownership.ts

[API index](../../README.md)

Source: [`packages/engine-cloudflare/src/conversation-ownership.ts`](../../../../packages/engine-cloudflare/src/conversation-ownership.ts).

## Symbol `ActivityState`

Kind: type.

[Source declaration](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L7).

```ts
type ActivityState = {
	readonly attempt: number;
	readonly children: readonly {
		readonly key: string;
		readonly runId: string;
	}[];
};
```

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

[Source declaration](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L22).

```ts
export interface CloudflareOwnership {
	readonly activityChildReceipts?: true;
	accepting(runId: string): Promise<boolean>;
	listTasks?(): Promise<readonly CoordinatedTask[]>;
	/** A settled owner can identify an already dispatched turn when retrying an interrupted admission. */
	reserve(runId: string, params: CloudflareWorkflowPayload, settledOwner?: string): Promise<Admission>;
	started(runId: string): Promise<void>;
	/** While termination is pending, reject new children but keep the task visible until a final seal. */
	seal(runId: string, phase?: "terminating"): Promise<readonly Admission[]>;
	/** Forward all three activity methods together to preserve child receipts across isolates. */
	openActivity?(runId: string, stepKey: string): Promise<ActivityState>;
	reserveActivityChild?(runId: string, stepKey: string, key: string, childRunId: string, params: CloudflareWorkflowPayload): Promise<Admission>;
	forgetActivityChildren?(runId: string, stepKey: string, keys: readonly string[]): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `activityChildReceipts` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L23) |
| `accepting` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L24) |
| `listTasks` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L25) |
| `reserve` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L27) |
| `started` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L28) |
| `seal` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L30) |
| `openActivity` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L32) |
| `reserveActivityChild` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L33) |
| `forgetActivityChildren` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L40) |

Referenced declarations: [`ActivityState`](conversation-ownership.md#symbol-activitystate), [`Admission`](conversation-ownership.md#symbol-admission), [`CloudflareWorkflowPayload`](workflow-bindings.md#symbol-cloudflareworkflowpayload), [`CoordinatedTask`](conversation-ownership.md#symbol-coordinatedtask).

## Symbol `CoordinatedTask`

Kind: interface.

[Source declaration](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L13).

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
| `runId` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L14) |
| `workflow` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L15) |
| `parentRunId` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L16) |
| `parentClosePolicy` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L17) |
| `conversationId` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L18) |
| `closing` | [Source](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L19) |

## Symbol `openCloudflareOwnership`

Kind: function.

[Source declaration](../../../../packages/engine-cloudflare/src/conversation-ownership.ts#L137).

```ts
export declare function openCloudflareOwnership(db: SqliteDatabase): Promise<CloudflareOwnership>;
```

Referenced declarations: [`CloudflareOwnership`](conversation-ownership.md#symbol-cloudflareownership), [`SqliteDatabase`](../spine/sqlite/database.md#symbol-sqlitedatabase).
