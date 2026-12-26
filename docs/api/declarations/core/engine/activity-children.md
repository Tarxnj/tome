# packages/core/src/engine/activity-children.ts

[API index](../../../README.md)

Source: [`packages/core/src/engine/activity-children.ts`](../../../../../packages/core/src/engine/activity-children.ts).

## Symbol `ActivityChildOwner`

Kind: interface.

[Source declaration](../../../../../packages/core/src/engine/activity-children.ts#L15).

```ts
export interface ActivityChildOwner {
	readonly signal: AbortSignal;
	/** Stop local waits without cancelling durable work during worker shutdown, replay or lost ownership. */
	interrupted(): boolean;
	/** Admit a child or return the ID recorded for this key. Reject attempts to claim another parent's run. */
	start(key: string, options: ChildRunOptions): Promise<string>;
	wait<R extends EngineJsonValue>(key: string, runId: string, signal: AbortSignal): Promise<RunOutcome<R>>;
	cancel: DurableEngine["cancelRun"];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `signal` | [Source](../../../../../packages/core/src/engine/activity-children.ts#L16) |
| `interrupted` | [Source](../../../../../packages/core/src/engine/activity-children.ts#L18) |
| `start` | [Source](../../../../../packages/core/src/engine/activity-children.ts#L20) |
| `wait` | [Source](../../../../../packages/core/src/engine/activity-children.ts#L21) |
| `cancel` | [Source](../../../../../packages/core/src/engine/activity-children.ts#L22) |

Referenced declarations: [`ChildRunOptions`](durable-engine.md#symbol-childrunoptions), [`DurableEngine`](durable-engine.md#symbol-durableengine), [`EngineJsonValue`](durable-engine.md#symbol-enginejsonvalue), [`RunOutcome`](durable-engine.md#symbol-runoutcome).

## Symbol `ActivityChildren`

Kind: interface.

[Source declaration](../../../../../packages/core/src/engine/activity-children.ts#L26).

```ts
export interface ActivityChildren {
	readonly keys: ReadonlySet<string>;
	readonly cancelled: ReadonlySet<string>;
	/** Stable step keys and child IDs to reattach during an in-memory retry. */
	readonly pending: ReadonlyMap<string, string>;
	readonly startChild: NonNullable<ActivityContext["startChild"]>;
	readonly restoreChildHandoffs: NonNullable<ActivityContext["restoreChildHandoffs"]>;
	/** Stop unclaimed children on exit. Retain existing admissions for a retry under the same key. */
	finish(next?: "retry" | "settle"): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `keys` | [Source](../../../../../packages/core/src/engine/activity-children.ts#L27) |
| `cancelled` | [Source](../../../../../packages/core/src/engine/activity-children.ts#L28) |
| `pending` | [Source](../../../../../packages/core/src/engine/activity-children.ts#L30) |
| `startChild` | [Source](../../../../../packages/core/src/engine/activity-children.ts#L31) |
| `restoreChildHandoffs` | [Source](../../../../../packages/core/src/engine/activity-children.ts#L32) |
| `finish` | [Source](../../../../../packages/core/src/engine/activity-children.ts#L34) |

Referenced declarations: [`ActivityContext`](durable-engine.md#symbol-activitycontext).

## Symbol `createActivityChildren`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/activity-children.ts#L58).

```ts
export declare function createActivityChildren(stepKey: string, owner: ActivityChildOwner, previous?: ReadonlyMap<string, string>): ActivityChildren;
```

Referenced declarations: [`ActivityChildOwner`](activity-children.md#symbol-activitychildowner), [`ActivityChildren`](activity-children.md#symbol-activitychildren).

## Symbol `recordedActivityChildren`

Kind: function.

[Source declaration](../../../../../packages/core/src/engine/activity-children.ts#L38).

```ts
export declare function recordedActivityChildren(journal: ReadonlyMap<string, Pick<PersistedJournalRow<number>, "kind" | "status" | "value_json">>): ReadonlyMap<string, ReadonlyMap<string, string>>;
```

Referenced declarations: [`PersistedJournalRow`](persisted-records.md#symbol-persistedjournalrow).
