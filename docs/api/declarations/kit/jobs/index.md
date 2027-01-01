# packages/kit/src/jobs/index.ts

[API index](../../../README.md)

Source: [`packages/kit/src/jobs/index.ts`](../../../../../packages/kit/src/jobs/index.ts).

## Symbol `JobContext`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/jobs/index.ts#L31).

```ts
export interface JobContext<C extends JobContract> {
	readonly id: string;
	readonly request: Static<C["request"]>;
	readonly attempt: number;
	readonly signal: AbortSignal;
	/** Stable for the same action across attempts, workers and contract upgrades. */
	operationKey(action: string): Promise<string>;
	report(progress: Static<C["progress"]>): Promise<void>;
	/** Consume the next input once. This is not an external side effect receipt. */
	receive(): Promise<Static<C["input"]>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `id` | [Source](../../../../../packages/kit/src/jobs/index.ts#L32) |
| `request` | [Source](../../../../../packages/kit/src/jobs/index.ts#L33) |
| `attempt` | [Source](../../../../../packages/kit/src/jobs/index.ts#L34) |
| `signal` | [Source](../../../../../packages/kit/src/jobs/index.ts#L35) |
| `operationKey` | [Source](../../../../../packages/kit/src/jobs/index.ts#L37) |
| `report` | [Source](../../../../../packages/kit/src/jobs/index.ts#L38) |
| `receive` | [Source](../../../../../packages/kit/src/jobs/index.ts#L40) |

Referenced declarations: [`JobContract`](index.md#symbol-jobcontract).

## Symbol `JobContract`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/jobs/index.ts#L12).

```ts
export interface JobContract {
	readonly name: string;
	readonly version: number;
	readonly request: TSchema;
	readonly result: TSchema;
	readonly progress: TSchema;
	readonly input: TSchema;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../../packages/kit/src/jobs/index.ts#L13) |
| `version` | [Source](../../../../../packages/kit/src/jobs/index.ts#L14) |
| `request` | [Source](../../../../../packages/kit/src/jobs/index.ts#L15) |
| `result` | [Source](../../../../../packages/kit/src/jobs/index.ts#L16) |
| `progress` | [Source](../../../../../packages/kit/src/jobs/index.ts#L17) |
| `input` | [Source](../../../../../packages/kit/src/jobs/index.ts#L18) |

## Symbol `JobOptions`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/jobs/index.ts#L53).

```ts
export interface JobOptions {
	scope: string;
	concurrency?: number;
	leaseMs?: number;
	pollMs?: number;
	now?: () => number;
	/** Hold interrupted jobs for review by default. Count the first attempt toward maxAttempts. */
	onInterrupt?: "review" | "cancel" | {
		readonly maxAttempts: number;
	};
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `scope` | [Source](../../../../../packages/kit/src/jobs/index.ts#L54) |
| `concurrency` | [Source](../../../../../packages/kit/src/jobs/index.ts#L55) |
| `leaseMs` | [Source](../../../../../packages/kit/src/jobs/index.ts#L56) |
| `pollMs` | [Source](../../../../../packages/kit/src/jobs/index.ts#L57) |
| `now` | [Source](../../../../../packages/kit/src/jobs/index.ts#L58) |
| `onInterrupt` | [Source](../../../../../packages/kit/src/jobs/index.ts#L60) |

## Symbol `JobSnapshot`

Kind: type.

[Source declaration](../../../../../packages/kit/src/jobs/index.ts#L20).

```ts
export type JobSnapshot<C extends JobContract> = {
	readonly id: string;
	readonly request: Static<C["request"]>;
	readonly attempt: number;
	readonly created: number;
	readonly updated: number;
	readonly progress?: Static<C["progress"]>;
} & ({
	readonly status: "completed";
	readonly result: Static<C["result"]>;
} | {
	readonly status: Exclude<JobStatus, "completed">;
});
```

Referenced declarations: [`JobContract`](index.md#symbol-jobcontract), [`JobStatus`](store.md#symbol-jobstatus).

## Symbol `JobWorker`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/jobs/index.ts#L42).

```ts
export interface JobWorker<C extends JobContract> {
	readonly signal: AbortSignal;
	run: (job: JobContext<C>) => Promise<Static<C["result"]>>;
	/** Commit local changes alongside the result using this transaction. */
	finish?: (tx: SqliteExecutor, completed: {
		id: string;
		attempt: number;
		result: Static<C["result"]>;
	}) => Promise<void>;
	/** Throw to stop accepting work and abort the remaining handlers. */
	onError: (error: unknown, id: string) => void | Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `signal` | [Source](../../../../../packages/kit/src/jobs/index.ts#L43) |
| `run` | [Source](../../../../../packages/kit/src/jobs/index.ts#L44) |
| `finish` | [Source](../../../../../packages/kit/src/jobs/index.ts#L46) |
| `onError` | [Source](../../../../../packages/kit/src/jobs/index.ts#L51) |

Referenced declarations: [`JobContext`](index.md#symbol-jobcontext), [`JobContract`](index.md#symbol-jobcontract), [`SqliteExecutor`](../sqlite/database.md#symbol-sqliteexecutor).

## Symbol `openJobs`

Kind: function.

[Source declaration](../../../../../packages/kit/src/jobs/index.ts#L96).

```ts
export declare function openJobs<C extends JobContract>(db: SqliteDatabase, definition: C, options: JobOptions): Promise<{
	versions: () => Promise<import("./versions.ts").JobVersionCount[]>;
	upgradeFrom<P extends JobContract>(source: P, converters?: import("./versions.ts").JobUpgrade<P, C>): Promise<number>;
	submitIn: (sql: SqliteExecutor, id: string, request: Static<C["request"]>) => Promise<boolean>;
	submit: (id: string, request: Static<C["request"]>) => Promise<boolean>;
	get(id: string): Promise<JobSnapshot<C> | undefined>;
	list(limit?: number): Promise<JobSnapshot<C>[]>;
	send(id: string, input: Static<C["input"]>): Promise<void>;
	recover: () => Promise<number>;
	retry(id: string): Promise<boolean>;
	cancel(id: string): Promise<boolean>;
	/** Claim one intent. A lost lease fences late writes. Interrupted work waits for review by default. */
	runNext(run: JobWorker<C>["run"], finish?: JobWorker<C>["finish"], stop?: AbortSignal): Promise<boolean>;
	/** Poll from one place per worker pool. Abort to stop taking requests and wait for running handlers. */
	serve(worker: JobWorker<C>): Promise<void>;
}>;
```

Referenced declarations: [`JobContract`](index.md#symbol-jobcontract), [`JobOptions`](index.md#symbol-joboptions), [`JobSnapshot`](index.md#symbol-jobsnapshot), [`JobUpgrade`](versions.md#symbol-jobupgrade), [`JobVersionCount`](versions.md#symbol-jobversioncount), [`JobWorker`](index.md#symbol-jobworker), [`SqliteDatabase`](../sqlite/database.md#symbol-sqlitedatabase), [`SqliteExecutor`](../sqlite/database.md#symbol-sqliteexecutor).
