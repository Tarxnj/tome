# packages/spine/src/jobs/index.ts

[API index](../../../README.md)

Source: [`packages/spine/src/jobs/index.ts`](../../../../../packages/spine/src/jobs/index.ts).

## Symbol `JobContext`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/jobs/index.ts#L28).

```ts
export interface JobContext<C extends JobContract> {
	readonly id: string;
	readonly request: Static<C["request"]>;
	readonly attempt: number;
	readonly signal: AbortSignal;
	report(progress: Static<C["progress"]>): Promise<void>;
	/** Consume the next input once. This is not an external side effect receipt. */
	receive(): Promise<Static<C["input"]>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `id` | [Source](../../../../../packages/spine/src/jobs/index.ts#L29) |
| `request` | [Source](../../../../../packages/spine/src/jobs/index.ts#L30) |
| `attempt` | [Source](../../../../../packages/spine/src/jobs/index.ts#L31) |
| `signal` | [Source](../../../../../packages/spine/src/jobs/index.ts#L32) |
| `report` | [Source](../../../../../packages/spine/src/jobs/index.ts#L33) |
| `receive` | [Source](../../../../../packages/spine/src/jobs/index.ts#L35) |

Referenced declarations: [`JobContract`](index.md#symbol-jobcontract).

## Symbol `JobContract`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/jobs/index.ts#L9).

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
| `name` | [Source](../../../../../packages/spine/src/jobs/index.ts#L10) |
| `version` | [Source](../../../../../packages/spine/src/jobs/index.ts#L11) |
| `request` | [Source](../../../../../packages/spine/src/jobs/index.ts#L12) |
| `result` | [Source](../../../../../packages/spine/src/jobs/index.ts#L13) |
| `progress` | [Source](../../../../../packages/spine/src/jobs/index.ts#L14) |
| `input` | [Source](../../../../../packages/spine/src/jobs/index.ts#L15) |

## Symbol `JobOptions`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/jobs/index.ts#L48).

```ts
export interface JobOptions {
	scope: string;
	concurrency?: number;
	leaseMs?: number;
	pollMs?: number;
	now?: () => number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `scope` | [Source](../../../../../packages/spine/src/jobs/index.ts#L49) |
| `concurrency` | [Source](../../../../../packages/spine/src/jobs/index.ts#L50) |
| `leaseMs` | [Source](../../../../../packages/spine/src/jobs/index.ts#L51) |
| `pollMs` | [Source](../../../../../packages/spine/src/jobs/index.ts#L52) |
| `now` | [Source](../../../../../packages/spine/src/jobs/index.ts#L53) |

## Symbol `JobSnapshot`

Kind: type.

[Source declaration](../../../../../packages/spine/src/jobs/index.ts#L17).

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

[Source declaration](../../../../../packages/spine/src/jobs/index.ts#L37).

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
| `signal` | [Source](../../../../../packages/spine/src/jobs/index.ts#L38) |
| `run` | [Source](../../../../../packages/spine/src/jobs/index.ts#L39) |
| `finish` | [Source](../../../../../packages/spine/src/jobs/index.ts#L41) |
| `onError` | [Source](../../../../../packages/spine/src/jobs/index.ts#L46) |

Referenced declarations: [`JobContext`](index.md#symbol-jobcontext), [`JobContract`](index.md#symbol-jobcontract), [`SqliteExecutor`](../sqlite/database.md#symbol-sqliteexecutor).

## Symbol `openJobs`

Kind: function.

[Source declaration](../../../../../packages/spine/src/jobs/index.ts#L89).

```ts
export declare function openJobs<C extends JobContract>(db: SqliteDatabase, contract: C, options: JobOptions): Promise<{
	submitIn: (sql: SqliteExecutor, id: string, request: Static<C["request"]>) => Promise<boolean>;
	submit: (id: string, request: Static<C["request"]>) => Promise<boolean>;
	get(id: string): Promise<JobSnapshot<C> | undefined>;
	list(limit?: number): Promise<JobSnapshot<C>[]>;
	send(id: string, input: Static<C["input"]>): Promise<void>;
	recover: () => Promise<number>;
	retry(id: string): Promise<boolean>;
	cancel(id: string): Promise<boolean>;
	/** Claim one intent. A lost lease fences late writes. Only an explicit retry can repeat interrupted work. */
	runNext(run: JobWorker<C>["run"], finish?: JobWorker<C>["finish"], stop?: AbortSignal): Promise<boolean>;
	/** Poll from one place per worker pool. Abort to stop taking requests and wait for running handlers. */
	serve(worker: JobWorker<C>): Promise<void>;
}>;
```

Referenced declarations: [`JobContract`](index.md#symbol-jobcontract), [`JobOptions`](index.md#symbol-joboptions), [`JobSnapshot`](index.md#symbol-jobsnapshot), [`JobWorker`](index.md#symbol-jobworker), [`SqliteDatabase`](../sqlite/database.md#symbol-sqlitedatabase), [`SqliteExecutor`](../sqlite/database.md#symbol-sqliteexecutor).
