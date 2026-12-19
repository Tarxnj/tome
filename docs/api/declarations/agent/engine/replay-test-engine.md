# packages/agent/src/engine/replay-test-engine.ts

[API index](../../../README.md)

Source: [`packages/agent/src/engine/replay-test-engine.ts`](../../../../../packages/agent/src/engine/replay-test-engine.ts).

## Symbol `ReplayTestEngine`

Kind: class.

[Source declaration](../../../../../packages/agent/src/engine/replay-test-engine.ts#L110).

```ts
export declare class ReplayTestEngine implements DurableEngine {
	readonly supervisedChildren = true;
	readonly buffersSignals = true;
	readonly validatesSignals = true;
	constructor(options?: ReplayTestEngineOptions);
	subscribeChanges(listener: () => void): () => void;
	getRunRecord(runId: string): Promise<RunRecord | undefined>;
	taskTreeSource(rootRunId: string): SnapshotSource<TaskTree>;
	listRunRecords(): Promise<readonly RunRecord[]>;
	/** Simulate a worker crash AFTER the named activity runs and BEFORE the engine journals its output. */
	injectCrashAfterActivityOnce(runId: string, stepKey: string): void;
	replayCount(runId: string): number;
	journalKeys(runId: string): readonly string[];
	register(definitions: {
		readonly workflows: readonly WorkflowDefinition[];
		readonly activities: ActivityMap;
	}): void;
	canOwnConversation(runId: string, scope?: import("@tome/core/engine").ApplicationTransactionScope): Promise<boolean | undefined>;
	startRunForOwner<I extends EngineJsonValue>(ownerRunId: string, options: StartRunOptions<I>): Promise<{
		readonly runId: string;
		readonly created: boolean;
	}>;
	startRun<I extends EngineJsonValue>(options: StartRunOptions<I>): Promise<{
		readonly runId: string;
		readonly created: boolean;
	}>;
	sendSignal<T extends EngineJsonValue>(options: SendSignalOptions<T>): Promise<"delivered" | "duplicate" | "not_found" | "closed">;
	getRun<R extends EngineJsonValue = EngineJsonValue>(runId: string): Promise<{
		readonly status: "running";
	} | RunOutcome<R> | undefined>;
	waitForRun<R extends EngineJsonValue = EngineJsonValue>(runId: string, signal?: AbortSignal): Promise<RunOutcome<R>>;
	cancelRun(runId: string, reason?: string): Promise<"cancelled" | "settled" | "not_found">;
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `supervisedChildren` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L111) |
| `buffersSignals` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L112) |
| `validatesSignals` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L113) |
| `constructor` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L142) |
| `subscribeChanges` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L150) |
| `getRunRecord` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L177) |
| `taskTreeSource` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L182) |
| `listRunRecords` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L209) |
| `injectCrashAfterActivityOnce` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L215) |
| `replayCount` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L219) |
| `journalKeys` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L223) |
| `register` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L227) |
| `canOwnConversation` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L236) |
| `startRunForOwner` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L245) |
| `startRun` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L249) |
| `sendSignal` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L1025) |
| `getRun` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L1040) |
| `waitForRun` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L1049) |
| `cancelRun` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L1058) |
| `close` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L1069) |

Referenced declarations: [`ActivityMap`](../../core/engine/durable-engine.md#symbol-activitymap), [`ApplicationTransactionScope`](../../core/engine/transactions.md#symbol-applicationtransactionscope), [`DurableEngine`](../../core/engine/durable-engine.md#symbol-durableengine), [`EngineJsonValue`](../../core/engine/durable-engine.md#symbol-enginejsonvalue), [`ReplayTestEngineOptions`](replay-test-engine.md#symbol-replaytestengineoptions), [`RunOutcome`](../../core/engine/durable-engine.md#symbol-runoutcome), [`RunRecord`](../../core/engine/durable-engine.md#symbol-runrecord), [`SendSignalOptions`](../../core/engine/durable-engine.md#symbol-sendsignaloptions), [`SnapshotSource`](../../core/snapshots.md#symbol-snapshotsource), [`StartRunOptions`](../../core/engine/durable-engine.md#symbol-startrunoptions), [`TaskTree`](../../core/engine/task-tree.md#symbol-tasktree), [`WorkflowDefinition`](../../core/engine/durable-engine.md#symbol-workflowdefinition).

## Symbol `ReplayTestEngineOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/engine/replay-test-engine.ts#L89).

```ts
export type ReplayTestEngineOptions = {
	readonly now?: () => number;
	readonly uuid?: () => string;
	readonly replayOnEveryStep?: boolean;
	readonly terminalParticipants?: readonly RunTerminalParticipant[];
	readonly onError?: (error: unknown) => void;
};
```

Referenced declarations: [`RunTerminalParticipant`](../../core/engine/durable-engine.md#symbol-runterminalparticipant).
