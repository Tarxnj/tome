# packages/environments/src/shell.ts

[API index](../../README.md)

Source: [`packages/environments/src/shell.ts`](../../../../packages/environments/src/shell.ts).

## Symbol `ExecutionError`

Kind: class.

[Source declaration](../../../../packages/environments/src/shell.ts#L6).

```ts
export declare class ExecutionError extends Error {
	code: ExecutionErrorCode;
	spillPath?: string;
	constructor(code: ExecutionErrorCode, message: string, cause?: Error);
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `code` | [Source](../../../../packages/environments/src/shell.ts#L7) |
| `spillPath` | [Source](../../../../packages/environments/src/shell.ts#L8) |
| `constructor` | [Source](../../../../packages/environments/src/shell.ts#L9) |

Referenced declarations: [`ExecutionErrorCode`](shell.md#symbol-executionerrorcode).

## Symbol `ExecutionErrorCode`

Kind: type.

[Source declaration](../../../../packages/environments/src/shell.ts#L4).

```ts
export type ExecutionErrorCode = "aborted" | "timeout" | "shell_unavailable" | "spawn_error" | "callback_error" | "unknown";
```

## Symbol `Shell`

Kind: interface.

[Source declaration](../../../../packages/environments/src/shell.ts#L47).

```ts
export interface Shell {
	exec(command: string | readonly string[], options: ShellExecOptions | undefined, context: Context): Promise<Result<ShellExecResult, ExecutionError>>;
	/** Terminate commands whose exec calls are pending; completed background descendants are caller-owned. */
	cleanup(context?: Context): Promise<void>;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `exec` | [Source](../../../../packages/environments/src/shell.ts#L48) |
| `cleanup` | [Source](../../../../packages/environments/src/shell.ts#L54) |

Referenced declarations: [`Context`](../core/context/index.md#symbol-context), [`ExecutionError`](shell.md#symbol-executionerror), [`Result`](result.md#symbol-result), [`ShellExecOptions`](shell.md#symbol-shellexecoptions), [`ShellExecResult`](shell.md#symbol-shellexecresult).

## Symbol `ShellExecOptions`

Kind: interface.

[Source declaration](../../../../packages/environments/src/shell.ts#L38).

```ts
export interface ShellExecOptions {
	cwd?: string;
	env?: Record<string, string>;
	inheritEnv?: boolean;
	timeout?: number;
	onOutput?: (text: string, context: Context, info: ShellOutputInfo) => void;
	spill?: ShellSpillOptions;
	window?: ShellOutputWindow;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `cwd` | [Source](../../../../packages/environments/src/shell.ts#L39) |
| `env` | [Source](../../../../packages/environments/src/shell.ts#L40) |
| `inheritEnv` | [Source](../../../../packages/environments/src/shell.ts#L41) |
| `timeout` | [Source](../../../../packages/environments/src/shell.ts#L42) |
| `onOutput` | [Source](../../../../packages/environments/src/shell.ts#L43) |
| `spill` | [Source](../../../../packages/environments/src/shell.ts#L44) |
| `window` | [Source](../../../../packages/environments/src/shell.ts#L45) |

Referenced declarations: [`Context`](../core/context/index.md#symbol-context), [`ShellOutputInfo`](shell.md#symbol-shelloutputinfo), [`ShellOutputWindow`](shell.md#symbol-shelloutputwindow), [`ShellSpillOptions`](shell.md#symbol-shellspilloptions).

## Symbol `ShellExecResult`

Kind: interface.

[Source declaration](../../../../packages/environments/src/shell.ts#L19).

```ts
export interface ShellExecResult {
	exitCode: number;
	spillPath?: string;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `exitCode` | [Source](../../../../packages/environments/src/shell.ts#L20) |
| `spillPath` | [Source](../../../../packages/environments/src/shell.ts#L21) |

## Symbol `ShellOutputInfo`

Kind: interface.

[Source declaration](../../../../packages/environments/src/shell.ts#L34).

```ts
export interface ShellOutputInfo {
	stream: "stdout" | "stderr";
	skipped?: ShellOutputSkip;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `stream` | [Source](../../../../packages/environments/src/shell.ts#L35) |
| `skipped` | [Source](../../../../packages/environments/src/shell.ts#L36) |

Referenced declarations: [`ShellOutputSkip`](shell.md#symbol-shelloutputskip).

## Symbol `ShellOutputSkip`

Kind: interface.

[Source declaration](../../../../packages/environments/src/shell.ts#L29).

```ts
export interface ShellOutputSkip {
	bytes: number;
	newlines: number;
	endsWithNewline: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `bytes` | [Source](../../../../packages/environments/src/shell.ts#L30) |
| `newlines` | [Source](../../../../packages/environments/src/shell.ts#L31) |
| `endsWithNewline` | [Source](../../../../packages/environments/src/shell.ts#L32) |

## Symbol `ShellOutputWindow`

Kind: interface.

[Source declaration](../../../../packages/environments/src/shell.ts#L23).

```ts
export interface ShellOutputWindow {
	maxBytes: number;
	maxLines: number;
	minIntervalMs: number;
	bytesPerSecond: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `maxBytes` | [Source](../../../../packages/environments/src/shell.ts#L24) |
| `maxLines` | [Source](../../../../packages/environments/src/shell.ts#L25) |
| `minIntervalMs` | [Source](../../../../packages/environments/src/shell.ts#L26) |
| `bytesPerSecond` | [Source](../../../../packages/environments/src/shell.ts#L27) |

## Symbol `ShellSpillOptions`

Kind: interface.

[Source declaration](../../../../packages/environments/src/shell.ts#L15).

```ts
export interface ShellSpillOptions {
	afterBytes: number;
	afterLines: number;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `afterBytes` | [Source](../../../../packages/environments/src/shell.ts#L16) |
| `afterLines` | [Source](../../../../packages/environments/src/shell.ts#L17) |
