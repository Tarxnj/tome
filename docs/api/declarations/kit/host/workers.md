# packages/kit/src/host/workers.ts

[API index](../../../README.md)

Source: [`packages/kit/src/host/workers.ts`](../../../../../packages/kit/src/host/workers.ts).

## Symbol `SessionPool`

Kind: class.

[Source declaration](../../../../../packages/kit/src/host/workers.ts#L72).

```ts
export declare class SessionPool<Host extends SessionSource> {
	constructor(host: Host, launch: (id: number, host: Host) => SessionProcess, { capacity, idleMs, pollMs, inspectMs }?: SessionPoolOptions);
	/** Read worker acknowledgements without probing processes or inferring success from the saved selection. */
	moduleStatus(): WorkerModuleStatus[];
	/** Read current capacity, queued sessions and optional per-worker samples. A stalled probe cannot delay work. */
	inspect(signal?: AbortSignal): Promise<SessionReport>;
	syncProviders(): void;
	whenIdle(change: (host: Host) => void): boolean;
	reload(): void;
	/** Save the module selection before activating staged workers. A failed save rolls back the staged modules. */
	changeModules(files: readonly string[], publish: () => void | Promise<void>, contract?: string): Promise<void>;
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/kit/src/host/workers.ts#L86) |
| `moduleStatus` | [Source](../../../../../packages/kit/src/host/workers.ts#L188) |
| `inspect` | [Source](../../../../../packages/kit/src/host/workers.ts#L208) |
| `syncProviders` | [Source](../../../../../packages/kit/src/host/workers.ts#L255) |
| `whenIdle` | [Source](../../../../../packages/kit/src/host/workers.ts#L258) |
| `reload` | [Source](../../../../../packages/kit/src/host/workers.ts#L263) |
| `changeModules` | [Source](../../../../../packages/kit/src/host/workers.ts#L267) |
| `close` | [Source](../../../../../packages/kit/src/host/workers.ts#L330) |

Referenced declarations: [`SessionPoolOptions`](workers.md#symbol-sessionpooloptions), [`SessionProcess`](workers.md#symbol-sessionprocess), [`SessionReport`](../transport/protocol.md#symbol-sessionreport), [`SessionSource`](workers.md#symbol-sessionsource), [`WorkerModuleStatus`](workers.md#symbol-workermodulestatus).

## Symbol `SessionPoolOptions`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/host/workers.ts#L64).

```ts
export interface SessionPoolOptions {
	capacity?: number;
	idleMs?: number;
	pollMs?: number;
	inspectMs?: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `capacity` | [Source](../../../../../packages/kit/src/host/workers.ts#L65) |
| `idleMs` | [Source](../../../../../packages/kit/src/host/workers.ts#L66) |
| `pollMs` | [Source](../../../../../packages/kit/src/host/workers.ts#L67) |
| `inspectMs` | [Source](../../../../../packages/kit/src/host/workers.ts#L68) |

## Symbol `SessionProcess`

Kind: type.

[Source declaration](../../../../../packages/kit/src/host/workers.ts#L36).

```ts
export type SessionProcess = {
	readonly done: Promise<boolean>;
	readonly supportsBundles?: boolean;
	readonly ready?: boolean;
	/** Active revisions reported by this worker. Omit if the launcher has no confirmation. */
	readonly moduleRevisions?: readonly LoadedModule[] | undefined;
	inspect?(signal: AbortSignal): Promise<ProcessSample>;
	/** Optional idle deadline in epoch milliseconds. Queued work still takes precedence. */
	readonly idleUntil?: number;
	lastActive: number;
	reload(): void;
	changeModules?(change: WorkerModuleChange): Promise<void>;
	syncProviders(): void;
	close(): Promise<unknown>;
};
```

Referenced declarations: [`LoadedModule`](../transport/protocol.md#symbol-loadedmodule), [`ProcessSample`](../transport/protocol.md#symbol-processsample), [`WorkerModuleChange`](workers.md#symbol-workermodulechange).

## Symbol `SessionSource`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/host/workers.ts#L18).

```ts
export interface SessionSource {
	settings: {
		files: readonly string[];
		contract?: string;
	};
	/** Check the candidate in a fresh process when there is no live worker to stage it. */
	checkIdleModules?(files: readonly string[], contract: string): Promise<void>;
	runnable(): Promise<number[]>;
	exited(id: number, failed: boolean): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `settings` | [Source](../../../../../packages/kit/src/host/workers.ts#L19) |
| `checkIdleModules` | [Source](../../../../../packages/kit/src/host/workers.ts#L21) |
| `runnable` | [Source](../../../../../packages/kit/src/host/workers.ts#L22) |
| `exited` | [Source](../../../../../packages/kit/src/host/workers.ts#L23) |

## Symbol `WorkerModuleChange`

Kind: type.

[Source declaration](../../../../../packages/kit/src/host/workers.ts#L27).

```ts
export type WorkerModuleChange = {
	phase: "stage";
	files: readonly string[];
	contract?: string;
} | {
	phase: "activate" | "rollback";
};
```

## Symbol `WorkerModuleError`

Kind: class.

[Source declaration](../../../../../packages/kit/src/host/workers.ts#L10).

```ts
export declare class WorkerModuleError extends Error {
	constructor(cause: unknown);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../../packages/kit/src/host/workers.ts#L11) |

## Symbol `WorkerModuleStatus`

Kind: type.

[Source declaration](../../../../../packages/kit/src/host/workers.ts#L31).

```ts
export type WorkerModuleStatus = {
	id: number;
	state: "starting" | "unreported" | "retired";
} | {
	id: number;
	state: "reported";
	revisions: readonly LoadedModule[];
	rejected?: true;
};
```

Referenced declarations: [`LoadedModule`](../transport/protocol.md#symbol-loadedmodule).
