# packages/spine/src/workers.ts

[API index](../../README.md)

Source: [`packages/spine/src/workers.ts`](../../../../packages/spine/src/workers.ts).

## Symbol `SessionPool`

Kind: class.

[Source declaration](../../../../packages/spine/src/workers.ts#L23).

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
| `constructor` | [Source](../../../../packages/spine/src/workers.ts#L31) |
| `syncProviders` | [Source](../../../../packages/spine/src/workers.ts#L93) |
| `whenIdle` | [Source](../../../../packages/spine/src/workers.ts#L96) |
| `reload` | [Source](../../../../packages/spine/src/workers.ts#L101) |
| `changeModules` | [Source](../../../../packages/spine/src/workers.ts#L105) |
| `close` | [Source](../../../../packages/spine/src/workers.ts#L152) |

Referenced declarations: [`SessionProcess`](workers.md#symbol-sessionprocess), [`SessionSource`](workers.md#symbol-sessionsource).

## Symbol `SessionProcess`

Kind: type.

[Source declaration](../../../../packages/spine/src/workers.ts#L13).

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

[Source declaration](../../../../packages/spine/src/workers.ts#L2).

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
| `settings` | [Source](../../../../packages/spine/src/workers.ts#L3) |
| `runnable` | [Source](../../../../packages/spine/src/workers.ts#L4) |
| `exited` | [Source](../../../../packages/spine/src/workers.ts#L5) |

## Symbol `WorkerModuleChange`

Kind: type.

[Source declaration](../../../../packages/spine/src/workers.ts#L9).

```ts
export type WorkerModuleChange = {
	phase: "stage";
	files: readonly string[];
	contract?: string;
} | {
	phase: "activate" | "rollback";
};
```
