# packages/spine/src/host/workers.ts

[API index](../../../README.md)

Source: [`packages/spine/src/host/workers.ts`](../../../../../packages/spine/src/host/workers.ts).

## Symbol `SessionPool`

Kind: class.

[Source declaration](../../../../../packages/spine/src/host/workers.ts#L39).

```ts
export declare class SessionPool<Host extends SessionSource> {
	constructor(host: Host, launch: (id: number, host: Host) => SessionProcess, { capacity, idleMs, pollMs, inspectMs }?: SessionPoolOptions);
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
| `constructor` | [Source](../../../../../packages/spine/src/host/workers.ts#L51) |
| `inspect` | [Source](../../../../../packages/spine/src/host/workers.ts#L146) |
| `syncProviders` | [Source](../../../../../packages/spine/src/host/workers.ts#L193) |
| `whenIdle` | [Source](../../../../../packages/spine/src/host/workers.ts#L196) |
| `reload` | [Source](../../../../../packages/spine/src/host/workers.ts#L201) |
| `changeModules` | [Source](../../../../../packages/spine/src/host/workers.ts#L205) |
| `close` | [Source](../../../../../packages/spine/src/host/workers.ts#L259) |

Referenced declarations: [`SessionPoolOptions`](workers.md#symbol-sessionpooloptions), [`SessionProcess`](workers.md#symbol-sessionprocess), [`SessionReport`](../transport/protocol.md#symbol-sessionreport), [`SessionSource`](workers.md#symbol-sessionsource).

## Symbol `SessionPoolOptions`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/host/workers.ts#L31).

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
| `capacity` | [Source](../../../../../packages/spine/src/host/workers.ts#L32) |
| `idleMs` | [Source](../../../../../packages/spine/src/host/workers.ts#L33) |
| `pollMs` | [Source](../../../../../packages/spine/src/host/workers.ts#L34) |
| `inspectMs` | [Source](../../../../../packages/spine/src/host/workers.ts#L35) |

## Symbol `SessionProcess`

Kind: type.

[Source declaration](../../../../../packages/spine/src/host/workers.ts#L20).

```ts
export type SessionProcess = {
	readonly done: Promise<boolean>;
	readonly supportsBundles?: boolean;
	readonly ready?: boolean;
	inspect?(signal: AbortSignal): Promise<ProcessSample>;
	lastActive: number;
	reload(): void;
	changeModules?(change: WorkerModuleChange): Promise<void>;
	syncProviders(): void;
	close(): Promise<unknown>;
};
```

Referenced declarations: [`ProcessSample`](../transport/protocol.md#symbol-processsample), [`WorkerModuleChange`](workers.md#symbol-workermodulechange).

## Symbol `SessionSource`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/host/workers.ts#L7).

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
| `settings` | [Source](../../../../../packages/spine/src/host/workers.ts#L8) |
| `checkIdleModules` | [Source](../../../../../packages/spine/src/host/workers.ts#L10) |
| `runnable` | [Source](../../../../../packages/spine/src/host/workers.ts#L11) |
| `exited` | [Source](../../../../../packages/spine/src/host/workers.ts#L12) |

## Symbol `WorkerModuleChange`

Kind: type.

[Source declaration](../../../../../packages/spine/src/host/workers.ts#L16).

```ts
export type WorkerModuleChange = {
	phase: "stage";
	files: readonly string[];
	contract?: string;
} | {
	phase: "activate" | "rollback";
};
```
