# packages/agent/src/engine/replay-test-engine.ts

[API index](../../../README.md)

Source: [`packages/agent/src/engine/replay-test-engine.ts`](../../../../../packages/agent/src/engine/replay-test-engine.ts).

## Symbol `ReplayTestEngine`

Kind: class.

[Source declaration](../../../../../packages/agent/src/engine/replay-test-engine.ts#L82).

```ts
export declare class ReplayTestEngine implements DurableEngine {
	readonly supervisedChildren = true;
	readonly buffersSignals = true;
	readonly validatesSignals = true;
	constructor(options?: ReplayTestEngineOptions);
	subscribeChanges(listener: () => void): () => void;
	getRunRecord(runId: string): Promise<RunRecord | undefined>;
	taskGraphSource(): SnapshotSource<TaskGraph>;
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
	canOwnConversation(runId: string, scope?: ApplicationTransactionScope): Promise<boolean | undefined>;
	startRunForOwner<I extends EngineJsonValue>(ownerRunId: string, options: StartRunOptions<I>): Promise<{
		readonly runId: string;
		readonly created: boolean;
	}>;
	startRun<I extends EngineJsonValue>(options: StartRunOptions<I>): Promise<{
		readonly runId: string;
		readonly created: boolean;
	}>;
	sendSignal<T extends EngineJsonValue>(request: SendSignalOptions<T>): Promise<"delivered" | "duplicate" | "not_found" | "closed">;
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
| `supervisedChildren` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L83) |
| `buffersSignals` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L84) |
| `validatesSignals` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L85) |
| `constructor` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L110) |
| `subscribeChanges` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L118) |
| `getRunRecord` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L121) |
| `taskGraphSource` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L124) |
| `taskTreeSource` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L127) |
| `listRunRecords` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L135) |
| `injectCrashAfterActivityOnce` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L141) |
| `replayCount` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L145) |
| `journalKeys` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L149) |
| `register` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L153) |
| `canOwnConversation` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L162) |
| `startRunForOwner` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L168) |
| `startRun` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L172) |
| `sendSignal` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L584) |
| `getRun` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L600) |
| `waitForRun` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L606) |
| `cancelRun` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L613) |
| `close` | [Source](../../../../../packages/agent/src/engine/replay-test-engine.ts#L617) |

Referenced declarations: [`ActivityMap`](../../core/engine/durable-engine.md#symbol-activitymap), [`ApplicationTransactionScope`](../../core/engine/transactions.md#symbol-applicationtransactionscope), [`DurableEngine`](../../core/engine/durable-engine.md#symbol-durableengine), [`EngineJsonValue`](../../core/engine/durable-engine.md#symbol-enginejsonvalue), [`ReplayTestEngineOptions`](replay-test-engine.md#symbol-replaytestengineoptions), [`RunOutcome`](../../core/engine/durable-engine.md#symbol-runoutcome), [`RunRecord`](../../core/engine/durable-engine.md#symbol-runrecord), [`SendSignalOptions`](../../core/engine/durable-engine.md#symbol-sendsignaloptions), [`SnapshotSource`](../../spine/state/index.md#symbol-snapshotsource), [`StartRunOptions`](../../core/engine/durable-engine.md#symbol-startrunoptions), [`TaskGraph`](../../core/engine/task-tree.md#symbol-taskgraph), [`TaskTree`](../../core/engine/task-tree.md#symbol-tasktree), [`WorkflowDefinition`](../../core/engine/durable-engine.md#symbol-workflowdefinition).

## Symbol `ReplayTestEngineOptions`

Kind: type.

[Source declaration](../../../../../packages/agent/src/engine/replay-test-engine.ts#L73).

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
