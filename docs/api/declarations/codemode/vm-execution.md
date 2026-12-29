# packages/codemode/src/vm-execution.ts

[API index](../../README.md)

Source: [`packages/codemode/src/vm-execution.ts`](../../../../packages/codemode/src/vm-execution.ts).

## Symbol `CodemodeSandboxBase`

Kind: class.

[Source declaration](../../../../packages/codemode/src/vm-execution.ts#L524).

```ts
export declare class CodemodeSandboxBase {
	constructor(options: T.CodemodeSandboxBaseOptions, launch: VmLauncher);
	registerTool(tool: T.CodemodeTool): void;
	unregisterTool(name: string): boolean;
	get tools(): T.CodemodeTool[];
	get globals(): T.CodemodeTool[];
	execute(code: string, options?: T.CodemodeExecuteOptions): Promise<T.CodemodeResult>;
	start(code: string, options: T.CodemodeRunOptions): T.CodemodeRun;
	close(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `constructor` | [Source](../../../../packages/codemode/src/vm-execution.ts#L532) |
| `registerTool` | [Source](../../../../packages/codemode/src/vm-execution.ts#L541) |
| `unregisterTool` | [Source](../../../../packages/codemode/src/vm-execution.ts#L545) |
| `tools` | [Source](../../../../packages/codemode/src/vm-execution.ts#L548) |
| `globals` | [Source](../../../../packages/codemode/src/vm-execution.ts#L551) |
| `execute` | [Source](../../../../packages/codemode/src/vm-execution.ts#L587) |
| `start` | [Source](../../../../packages/codemode/src/vm-execution.ts#L599) |
| `close` | [Source](../../../../packages/codemode/src/vm-execution.ts#L619) |

Referenced declarations: [`CodemodeExecuteOptions`](sandbox/sandbox-types.md#symbol-codemodeexecuteoptions), [`CodemodeResult`](sandbox/sandbox-types.md#symbol-codemoderesult), [`CodemodeRun`](sandbox/sandbox-types.md#symbol-codemoderun), [`CodemodeRunOptions`](sandbox/sandbox-types.md#symbol-codemoderunoptions), [`CodemodeSandboxBaseOptions`](sandbox/sandbox-types.md#symbol-codemodesandboxbaseoptions), [`CodemodeTool`](sandbox/sandbox-types.md#symbol-codemodetool), [`VmLauncher`](vm-execution.md#symbol-vmlauncher).

## Symbol `DEFAULT_CODEMODE_MEMORY_LIMIT_BYTES`

Kind: value.

[Source declaration](../../../../packages/codemode/src/vm-execution.ts#L507).

```ts
declare const DEFAULT_CODEMODE_MEMORY_LIMIT_BYTES: number;
```

## Symbol `DEFAULT_CODEMODE_TIMEOUT_MS`

Kind: value.

[Source declaration](../../../../packages/codemode/src/vm-execution.ts#L506).

```ts
declare const DEFAULT_CODEMODE_TIMEOUT_MS = 30000;
```

## Symbol `VmChannel`

Kind: interface.

[Source declaration](../../../../packages/codemode/src/vm-execution.ts#L17).

```ts
export interface VmChannel {
	post(message: HostToWorkerMessage): void;
	stop(): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `post` | [Source](../../../../packages/codemode/src/vm-execution.ts#L18) |
| `stop` | [Source](../../../../packages/codemode/src/vm-execution.ts#L19) |

Referenced declarations: [`HostToWorkerMessage`](worker-messages.md#symbol-hosttoworkermessage).

## Symbol `VmEvents`

Kind: interface.

[Source declaration](../../../../packages/codemode/src/vm-execution.ts#L12).

```ts
interface VmEvents {
	readonly signal?: AbortSignal;
	message(message: unknown): void;
	failure(error: T.CodemodeError): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `signal` | [Source](../../../../packages/codemode/src/vm-execution.ts#L13) |
| `message` | [Source](../../../../packages/codemode/src/vm-execution.ts#L14) |
| `failure` | [Source](../../../../packages/codemode/src/vm-execution.ts#L15) |

Referenced declarations: [`CodemodeError`](sandbox/sandbox-types.md#symbol-codemodeerror).

## Symbol `VmLauncher`

Kind: type.

[Source declaration](../../../../packages/codemode/src/vm-execution.ts#L23).

```ts
export type VmLauncher = (data: VmStartData, events: VmEvents) => VmChannel | Promise<VmChannel>;
```

Referenced declarations: [`VmChannel`](vm-execution.md#symbol-vmchannel), [`VmEvents`](vm-execution.md#symbol-vmevents), [`VmStartData`](worker-messages.md#symbol-vmstartdata).

## Symbol `codemodeLimits`

Kind: function.

[Source declaration](../../../../packages/codemode/src/vm-execution.ts#L514).

```ts
export declare function codemodeLimits({ timeoutMs, memoryLimitBytes, }?: Pick<T.CodemodeSandboxBaseOptions, "timeoutMs" | "memoryLimitBytes">): {
	timeoutMs: number;
	memoryLimitBytes: number;
};
```

Referenced declarations: [`CodemodeSandboxBaseOptions`](sandbox/sandbox-types.md#symbol-codemodesandboxbaseoptions).
