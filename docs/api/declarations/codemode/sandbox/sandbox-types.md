# packages/codemode/src/sandbox/sandbox-types.ts

[API index](../../../README.md)

Source: [`packages/codemode/src/sandbox/sandbox-types.ts`](../../../../../packages/codemode/src/sandbox/sandbox-types.ts).

## Symbol `CodemodeCall`

Kind: interface.

[Source declaration](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L19).

```ts
export interface CodemodeCall {
	name: string;
	status: CodemodeCallStatus;
	durationMs: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L20) |
| `status` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L21) |
| `durationMs` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L22) |

Referenced declarations: [`CodemodeCallStatus`](sandbox-types.md#symbol-codemodecallstatus).

## Symbol `CodemodeCallStatus`

Kind: type.

[Source declaration](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L18).

```ts
export type CodemodeCallStatus = "ok" | "error" | "cancelled";
```

## Symbol `CodemodeDeclaredGlobal`

Kind: interface.

[Source declaration](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L68).

```ts
export interface CodemodeDeclaredGlobal {
	name: string;
	spread?: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L69) |
| `spread` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L70) |

## Symbol `CodemodeDeclaredTool`

Kind: interface.

[Source declaration](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L63).

```ts
export interface CodemodeDeclaredTool {
	name: string;
	jsName?: string;
	description?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L64) |
| `jsName` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L65) |
| `description` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L66) |

## Symbol `CodemodeDuring`

Kind: interface.

[Source declaration](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L35).

```ts
export interface CodemodeDuring {
	seq: number;
	issued: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `seq` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L36) |
| `issued` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L37) |

## Symbol `CodemodeError`

Kind: interface.

[Source declaration](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L25).

```ts
export interface CodemodeError {
	kind: CodemodeErrorKind;
	name?: string;
	message: string;
	stack?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `kind` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L26) |
| `name` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L27) |
| `message` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L28) |
| `stack` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L29) |

Referenced declarations: [`CodemodeErrorKind`](sandbox-types.md#symbol-codemodeerrorkind).

## Symbol `CodemodeErrorKind`

Kind: type.

[Source declaration](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L24).

```ts
export type CodemodeErrorKind = "script" | "timeout" | "aborted" | "sandbox";
```

## Symbol `CodemodeExecuteOptions`

Kind: interface.

[Source declaration](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L74).

```ts
export interface CodemodeExecuteOptions {
	pendingNamespaces?: readonly string[];
	executePending?(member: string, args: unknown, context: CodemodeToolContext & {
		namespace: string;
	}): unknown | Promise<unknown>;
	signal?: AbortSignal;
	timeoutMs?: number;
	store?: Readonly<Record<string, unknown>>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `pendingNamespaces` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L75) |
| `executePending` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L76) |
| `signal` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L81) |
| `timeoutMs` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L82) |
| `store` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L83) |

Referenced declarations: [`CodemodeToolContext`](sandbox-types.md#symbol-codemodetoolcontext).

## Symbol `CodemodeHostCall`

Kind: interface.

[Source declaration](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L56).

```ts
export interface CodemodeHostCall {
	id: number;
	target: "tool" | "global";
	name: string;
	namespace?: string;
	args: unknown;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `id` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L57) |
| `target` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L58) |
| `name` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L59) |
| `namespace` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L60) |
| `args` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L61) |

## Symbol `CodemodeJsonSchema`

Kind: type.

[Source declaration](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L6).

```ts
export type CodemodeJsonSchema = boolean | {
	[key: string]: unknown;
};
```

## Symbol `CodemodeOutcome`

Kind: type.

[Source declaration](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L72).

```ts
export type CodemodeOutcome = {
	ok: true;
	value: unknown;
} | {
	ok: false;
	message: string;
	properties?: Record<string, unknown>;
};
```

## Symbol `CodemodeOutputItem`

Kind: type.

[Source declaration](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L16).

```ts
export type CodemodeOutputItem = {
	type: "text";
	text: string;
	console?: true;
} | {
	type: "image";
	data: string;
	mimeType: string;
};
```

## Symbol `CodemodeResult`

Kind: type.

[Source declaration](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L40).

```ts
export type CodemodeResult = RunOutput & ({
	ok: true;
	value: unknown;
	storeWrites: CodemodeStoreWrites;
} | {
	ok: false;
	error: CodemodeError;
});
```

Referenced declarations: [`CodemodeError`](sandbox-types.md#symbol-codemodeerror), [`CodemodeStoreWrites`](sandbox-types.md#symbol-codemodestorewrites), [`RunOutput`](sandbox-types.md#symbol-runoutput).

## Symbol `CodemodeRun`

Kind: interface.

[Source declaration](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L94).

```ts
export interface CodemodeRun {
	readonly result: Promise<CodemodeResult>;
	readonly finished: boolean;
	deliver(seq: number, now: number, id: number, outcome: CodemodeOutcome): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `result` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L95) |
| `finished` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L96) |
| `deliver` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L97) |

Referenced declarations: [`CodemodeOutcome`](sandbox-types.md#symbol-codemodeoutcome), [`CodemodeResult`](sandbox-types.md#symbol-codemoderesult).

## Symbol `CodemodeRunOptions`

Kind: interface.

[Source declaration](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L85).

```ts
export interface CodemodeRunOptions extends CodemodeExecuteOptions {
	startedAt: number;
	seed: number;
	tools?: CodemodeDeclaredTool[];
	globals?: CodemodeDeclaredGlobal[];
	onStarted?(fingerprint: string): void;
	onCall(call: CodemodeHostCall): void;
	onIdle?(seq: number, issued: number): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `startedAt` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L86) |
| `seed` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L87) |
| `tools` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L88) |
| `globals` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L89) |
| `onStarted` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L90) |
| `onCall` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L91) |
| `onIdle` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L92) |

Referenced declarations: [`CodemodeDeclaredGlobal`](sandbox-types.md#symbol-codemodedeclaredglobal), [`CodemodeDeclaredTool`](sandbox-types.md#symbol-codemodedeclaredtool), [`CodemodeExecuteOptions`](sandbox-types.md#symbol-codemodeexecuteoptions), [`CodemodeHostCall`](sandbox-types.md#symbol-codemodehostcall).

## Symbol `CodemodeSandboxBaseOptions`

Kind: interface.

[Source declaration](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L42).

```ts
export interface CodemodeSandboxBaseOptions {
	tools?: CodemodeTool[];
	globals?: CodemodeTool[];
	timeoutMs?: number;
	memoryLimitBytes?: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `tools` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L43) |
| `globals` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L44) |
| `timeoutMs` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L45) |
| `memoryLimitBytes` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L46) |

Referenced declarations: [`CodemodeTool`](sandbox-types.md#symbol-codemodetool).

## Symbol `CodemodeSandboxOptions`

Kind: interface.

[Source declaration](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L48).

```ts
export interface CodemodeSandboxOptions extends CodemodeSandboxBaseOptions {
	wasm?: CodemodeWasmModule | Promise<CodemodeWasmModule>;
	workerUrl?: string | URL;
	/** Keep workers referenced until exit and wait for all of them in close(). */
	drainOnClose?: boolean;
	acquireWorker?(): () => void;
	onWorkerStarted?(exited: Promise<void>): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `wasm` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L49) |
| `workerUrl` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L50) |
| `drainOnClose` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L52) |
| `acquireWorker` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L53) |
| `onWorkerStarted` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L54) |

Referenced declarations: [`CodemodeSandboxBaseOptions`](sandbox-types.md#symbol-codemodesandboxbaseoptions), [`CodemodeWasmModule`](load-wasm.md#symbol-codemodewasmmodule).

## Symbol `CodemodeStoreWrites`

Kind: interface.

[Source declaration](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L31).

```ts
export interface CodemodeStoreWrites {
	set: Record<string, unknown>;
	delete: string[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `set` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L32) |
| `delete` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L33) |

## Symbol `CodemodeTool`

Kind: interface.

[Source declaration](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L7).

```ts
export interface CodemodeTool {
	name: string;
	description?: string;
	inputSchema?: CodemodeJsonSchema;
	outputSchema?: CodemodeJsonSchema;
	spread?: boolean;
	signature?: string;
	execute(args: unknown, context: CodemodeToolContext): unknown | Promise<unknown>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `name` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L8) |
| `description` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L9) |
| `inputSchema` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L10) |
| `outputSchema` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L11) |
| `spread` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L12) |
| `signature` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L13) |
| `execute` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L14) |

Referenced declarations: [`CodemodeJsonSchema`](sandbox-types.md#symbol-codemodejsonschema), [`CodemodeToolContext`](sandbox-types.md#symbol-codemodetoolcontext).

## Symbol `CodemodeToolContext`

Kind: interface.

[Source declaration](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L3).

```ts
export interface CodemodeToolContext {
	signal: AbortSignal;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `signal` | [Source](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L4) |

## Symbol `RunOutput`

Kind: type.

[Source declaration](../../../../../packages/codemode/src/sandbox/sandbox-types.ts#L39).

```ts
type RunOutput = {
	output: CodemodeOutputItem[];
	calls: CodemodeCall[];
	during?: CodemodeDuring;
};
```

Referenced declarations: [`CodemodeCall`](sandbox-types.md#symbol-codemodecall), [`CodemodeDuring`](sandbox-types.md#symbol-codemodeduring), [`CodemodeOutputItem`](sandbox-types.md#symbol-codemodeoutputitem).
