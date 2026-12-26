# packages/spine/src/host/workers.ts

[API index](../../../README.md)

Source: [`packages/spine/src/host/workers.ts`](../../../../../packages/spine/src/host/workers.ts).

## Symbol `SessionPool`

Kind: class.

[Source declaration](../../../../../packages/spine/src/host/workers.ts#L25).

```ts
export declare class SessionPool<Host extends SessionSource> {
	constructor(host: Host, launch: (id: number, host: Host) => SessionProcess);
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
| `constructor` | [Source](../../../../../packages/spine/src/host/workers.ts#L34) |
| `syncProviders` | [Source](../../../../../packages/spine/src/host/workers.ts#L110) |
| `whenIdle` | [Source](../../../../../packages/spine/src/host/workers.ts#L113) |
| `reload` | [Source](../../../../../packages/spine/src/host/workers.ts#L118) |
| `changeModules` | [Source](../../../../../packages/spine/src/host/workers.ts#L122) |
| `close` | [Source](../../../../../packages/spine/src/host/workers.ts#L175) |

Referenced declarations: [`SessionProcess`](workers.md#symbol-sessionprocess), [`SessionSource`](workers.md#symbol-sessionsource).

## Symbol `SessionProcess`

Kind: type.

[Source declaration](../../../../../packages/spine/src/host/workers.ts#L15).

```ts
export type SessionProcess = {
	readonly done: Promise<boolean>;
	readonly supportsBundles?: boolean;
	lastActive: number;
	reload(): void;
	changeModules?(change: WorkerModuleChange): Promise<void>;
	syncProviders(): void;
	close(): Promise<unknown>;
};
```

Referenced declarations: [`WorkerModuleChange`](workers.md#symbol-workermodulechange).

## Symbol `SessionSource`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/host/workers.ts#L4).

```ts
export interface SessionSource {
	settings: {
		files: readonly string[];
		contract?: string;
	};
	runnable(): Promise<number[]>;
	exited(id: number, failed: boolean): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `settings` | [Source](../../../../../packages/spine/src/host/workers.ts#L5) |
| `runnable` | [Source](../../../../../packages/spine/src/host/workers.ts#L6) |
| `exited` | [Source](../../../../../packages/spine/src/host/workers.ts#L7) |

## Symbol `WorkerModuleChange`

Kind: type.

[Source declaration](../../../../../packages/spine/src/host/workers.ts#L11).

```ts
export type WorkerModuleChange = {
	phase: "stage";
	files: readonly string[];
	contract?: string;
} | {
	phase: "activate" | "rollback";
};
```
