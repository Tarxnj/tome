# packages/tools/src/coding/shell.ts

[API index](../../../README.md)

Source: [`packages/tools/src/coding/shell.ts`](../../../../../packages/tools/src/coding/shell.ts).

## Symbol `BashExecution`

Kind: interface.

[Source declaration](../../../../../packages/tools/src/coding/shell.ts#L28).

```ts
export interface BashExecution {
	command: string;
	cwd: string;
	env: Record<string, string>;
	inheritEnv: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `command` | [Source](../../../../../packages/tools/src/coding/shell.ts#L29) |
| `cwd` | [Source](../../../../../packages/tools/src/coding/shell.ts#L30) |
| `env` | [Source](../../../../../packages/tools/src/coding/shell.ts#L31) |
| `inheritEnv` | [Source](../../../../../packages/tools/src/coding/shell.ts#L32) |

## Symbol `BashPrepare`

Kind: type.

[Source declaration](../../../../../packages/tools/src/coding/shell.ts#L34).

```ts
export type BashPrepare = (execution: BashExecution, api: ToolExecutionApi, context: Context) => void | Promise<void>;
```

Referenced declarations: [`BashExecution`](shell.md#symbol-bashexecution), [`Context`](../../kit/context/index.md#symbol-context), [`ToolExecutionApi`](../../agent/tools/tool-execution.md#symbol-toolexecutionapi).

## Symbol `BashToolInput`

Kind: type.

[Source declaration](../../../../../packages/tools/src/coding/shell.ts#L25).

```ts
export type BashToolInput = Static<typeof bashSchema>;
```

Referenced declarations: [`bashSchema`](shell.md#symbol-bashschema).

## Symbol `BashToolOptions`

Kind: interface.

[Source declaration](../../../../../packages/tools/src/coding/shell.ts#L35).

```ts
export interface BashToolOptions extends TruncationOptions {
	commandPrefix?: string;
	prepare?: BashPrepare;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `commandPrefix` | [Source](../../../../../packages/tools/src/coding/shell.ts#L36) |
| `prepare` | [Source](../../../../../packages/tools/src/coding/shell.ts#L37) |

Referenced declarations: [`BashPrepare`](shell.md#symbol-bashprepare), [`TruncationOptions`](../../kit/output.md#symbol-truncationoptions).

## Symbol `PowerShellToolInput`

Kind: type.

[Source declaration](../../../../../packages/tools/src/coding/shell.ts#L26).

```ts
export type PowerShellToolInput = Static<typeof powershellSchema>;
```

Referenced declarations: [`powershellSchema`](shell.md#symbol-powershellschema).

## Symbol `PowerShellToolOptions`

Kind: interface.

[Source declaration](../../../../../packages/tools/src/coding/shell.ts#L39).

```ts
export interface PowerShellToolOptions extends BashToolOptions {
	programs?: readonly string[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `programs` | [Source](../../../../../packages/tools/src/coding/shell.ts#L40) |

Referenced declarations: [`BashToolOptions`](shell.md#symbol-bashtooloptions).

## Symbol `bashSchema`

Kind: value.

[Source declaration](../../../../../packages/tools/src/coding/shell.ts#L8).

```ts
declare const bashSchema: Type.TObject<{
	command: Type.TString;
	timeout: Type.TOptional<Type.TNumber>;
}>;
```

## Symbol `createBashTool`

Kind: function.

[Source declaration](../../../../../packages/tools/src/coding/shell.ts#L143).

```ts
export declare function createBashTool(options?: BashToolOptions): import("@tome/agent").ToolRegistration<Type.TObject<{
	command: Type.TString;
	timeout: Type.TOptional<Type.TNumber>;
}>, import("@tome/kit/json").JsonValue, import("@tome/kit/json").JsonValue, Type.TObject<{
	output: Type.TString;
	truncated: Type.TBoolean;
	outputDetached: Type.TOptional<Type.TBoolean>;
	fullOutputPath: Type.TOptional<Type.TString>;
	exitCode: Type.TNumber;
}>>;
```

Referenced declarations: [`BashToolOptions`](shell.md#symbol-bashtooloptions), [`JsonValue`](../../kit/json.md#symbol-jsonvalue), [`ToolRegistration`](../../agent/tools/tool-execution.md#symbol-toolregistration).

## Symbol `createPowerShellTool`

Kind: function.

[Source declaration](../../../../../packages/tools/src/coding/shell.ts#L154).

```ts
export declare function createPowerShellTool(options?: PowerShellToolOptions): import("@tome/agent").ToolRegistration<Type.TObject<{
	command: Type.TString;
	timeout: Type.TOptional<Type.TNumber>;
}>, import("@tome/kit/json").JsonValue, import("@tome/kit/json").JsonValue, Type.TObject<{
	output: Type.TString;
	truncated: Type.TBoolean;
	outputDetached: Type.TOptional<Type.TBoolean>;
	fullOutputPath: Type.TOptional<Type.TString>;
	exitCode: Type.TNumber;
}>>;
```

Referenced declarations: [`JsonValue`](../../kit/json.md#symbol-jsonvalue), [`PowerShellToolOptions`](shell.md#symbol-powershelltooloptions), [`ToolRegistration`](../../agent/tools/tool-execution.md#symbol-toolregistration).

## Symbol `powershellSchema`

Kind: value.

[Source declaration](../../../../../packages/tools/src/coding/shell.ts#L12).

```ts
declare const powershellSchema: Type.TObject<{
	command: Type.TString;
	timeout: Type.TOptional<Type.TNumber>;
}>;
```
