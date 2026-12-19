# packages/tools/src/coding/shell.ts

[API index](../../../README.md)

Source: [`packages/tools/src/coding/shell.ts`](../../../../../packages/tools/src/coding/shell.ts).

## Symbol `BashExecution`

Kind: interface.

[Source declaration](../../../../../packages/tools/src/coding/shell.ts#L24).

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
| `command` | [Source](../../../../../packages/tools/src/coding/shell.ts#L25) |
| `cwd` | [Source](../../../../../packages/tools/src/coding/shell.ts#L26) |
| `env` | [Source](../../../../../packages/tools/src/coding/shell.ts#L27) |
| `inheritEnv` | [Source](../../../../../packages/tools/src/coding/shell.ts#L28) |

## Symbol `BashPrepare`

Kind: type.

[Source declaration](../../../../../packages/tools/src/coding/shell.ts#L30).

```ts
export type BashPrepare = (execution: BashExecution, api: ToolExecutionApi, context: Context) => void | Promise<void>;
```

Referenced declarations: [`BashExecution`](shell.md#symbol-bashexecution), [`Context`](../../core/context/index.md#symbol-context), [`ToolExecutionApi`](../../agent/tools/tool-execution.md#symbol-toolexecutionapi).

## Symbol `BashToolInput`

Kind: type.

[Source declaration](../../../../../packages/tools/src/coding/shell.ts#L21).

```ts
export type BashToolInput = Static<typeof bashSchema>;
```

Referenced declarations: [`bashSchema`](shell.md#symbol-bashschema).

## Symbol `BashToolOptions`

Kind: interface.

[Source declaration](../../../../../packages/tools/src/coding/shell.ts#L31).

```ts
export interface BashToolOptions {
	commandPrefix?: string;
	prepare?: BashPrepare;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `commandPrefix` | [Source](../../../../../packages/tools/src/coding/shell.ts#L32) |
| `prepare` | [Source](../../../../../packages/tools/src/coding/shell.ts#L33) |

Referenced declarations: [`BashPrepare`](shell.md#symbol-bashprepare).

## Symbol `PowerShellToolInput`

Kind: type.

[Source declaration](../../../../../packages/tools/src/coding/shell.ts#L22).

```ts
export type PowerShellToolInput = Static<typeof powershellSchema>;
```

Referenced declarations: [`powershellSchema`](shell.md#symbol-powershellschema).

## Symbol `PowerShellToolOptions`

Kind: interface.

[Source declaration](../../../../../packages/tools/src/coding/shell.ts#L35).

```ts
export interface PowerShellToolOptions extends BashToolOptions {
	programs?: readonly string[];
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `programs` | [Source](../../../../../packages/tools/src/coding/shell.ts#L36) |

Referenced declarations: [`BashToolOptions`](shell.md#symbol-bashtooloptions).

## Symbol `bashSchema`

Kind: value.

[Source declaration](../../../../../packages/tools/src/coding/shell.ts#L7).

```ts
declare const bashSchema: Type.TObject<{
	command: Type.TString;
	timeout: Type.TOptional<Type.TNumber>;
}>;
```

## Symbol `createBashTool`

Kind: function.

[Source declaration](../../../../../packages/tools/src/coding/shell.ts#L123).

```ts
export declare function createBashTool(options?: BashToolOptions): import("@tome/agent").ToolRegistration<Type.TObject<{
	command: Type.TString;
	timeout: Type.TOptional<Type.TNumber>;
}>, import("@tome/core").JsonValue, import("@tome/core").JsonValue, Type.TObject<{
	output: Type.TString;
	truncated: Type.TBoolean;
	fullOutputPath: Type.TOptional<Type.TString>;
	exitCode: Type.TNumber;
}>>;
```

Referenced declarations: [`BashToolOptions`](shell.md#symbol-bashtooloptions), [`JsonValue`](../../core/engine/parse-json.md#symbol-jsonvalue), [`ToolRegistration`](../../agent/tools/tool-execution.md#symbol-toolregistration).

## Symbol `createPowerShellTool`

Kind: function.

[Source declaration](../../../../../packages/tools/src/coding/shell.ts#L133).

```ts
export declare function createPowerShellTool(options?: PowerShellToolOptions): import("@tome/agent").ToolRegistration<Type.TObject<{
	command: Type.TString;
	timeout: Type.TOptional<Type.TNumber>;
}>, import("@tome/core").JsonValue, import("@tome/core").JsonValue, Type.TObject<{
	output: Type.TString;
	truncated: Type.TBoolean;
	fullOutputPath: Type.TOptional<Type.TString>;
	exitCode: Type.TNumber;
}>>;
```

Referenced declarations: [`JsonValue`](../../core/engine/parse-json.md#symbol-jsonvalue), [`PowerShellToolOptions`](shell.md#symbol-powershelltooloptions), [`ToolRegistration`](../../agent/tools/tool-execution.md#symbol-toolregistration).

## Symbol `powershellSchema`

Kind: value.

[Source declaration](../../../../../packages/tools/src/coding/shell.ts#L11).

```ts
declare const powershellSchema: Type.TObject<{
	command: Type.TString;
	timeout: Type.TOptional<Type.TNumber>;
}>;
```
