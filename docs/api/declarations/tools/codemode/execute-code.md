# packages/tools/src/codemode/execute-code.ts

[API index](../../../README.md)

Source: [`packages/tools/src/codemode/execute-code.ts`](../../../../../packages/tools/src/codemode/execute-code.ts).

## Symbol `CODEMODE_MODULE_VERSION`

Kind: value.

[Source declaration](../../../../../packages/tools/src/codemode/execute-code.ts#L63).

```ts
declare const CODEMODE_MODULE_VERSION = 2;
```

## Symbol `CODEMODE_STORE_STATE_NS`

Kind: value.

[Source declaration](../../../../../packages/tools/src/codemode/execute-code.ts#L65).

```ts
declare const CODEMODE_STORE_STATE_NS = "tome.codemode.store";
```

## Symbol `CODEMODE_TOOL_NAME`

Kind: value.

[Source declaration](../../../../../packages/tools/src/codemode/execute-code.ts#L64).

```ts
declare const CODEMODE_TOOL_NAME = "codemode";
```

## Symbol `CodemodeGlobal`

Kind: type.

[Source declaration](../../../../../packages/tools/src/codemode/execute-code.ts#L67).

```ts
export type CodemodeGlobal = {
	readonly name: string;
	readonly spread?: boolean;
	execute(args: unknown, api: ToolExecutionApi, context: Context): Promise<JsonValue | undefined>;
};
```

Referenced declarations: [`Context`](../../kit/context/index.md#symbol-context), [`JsonValue`](../../kit/json.md#symbol-jsonvalue), [`ToolExecutionApi`](../../agent/tools/tool-execution.md#symbol-toolexecutionapi).

## Symbol `CodemodeToolInput`

Kind: type.

[Source declaration](../../../../../packages/tools/src/codemode/execute-code.ts#L77).

```ts
export type CodemodeToolInput = Static<typeof parameters>;
```

Referenced declarations: [`parameters`](execute-code.md#symbol-parameters).

## Symbol `CodemodeToolOptions`

Kind: type.

[Source declaration](../../../../../packages/tools/src/codemode/execute-code.ts#L79).

```ts
export type CodemodeToolOptions = {
	readonly sandbox?: CodemodeSandboxBase | (() => CodemodeSandboxBase);
	readonly timeoutMs?: number;
	readonly memoryLimitBytes?: number;
	/** Sample the built-in sandbox limits once per new script. Explicit static limits remain upper bounds. */
	readonly getLimits?: (context: Context) => Promise<{
		timeoutMs: number;
		memoryLimitBytes: number;
	}>;
	readonly maxOutputTokens?: number;
	readonly inlineBudget?: number;
	readonly includeDetails?: readonly string[];
	/** Save up to 500 characters of successful text output for these nested tools. */
	readonly previewOutput?: readonly string[];
	readonly models?: boolean;
	readonly globals?: readonly CodemodeGlobal[];
};
```

Referenced declarations: [`CodemodeGlobal`](execute-code.md#symbol-codemodeglobal), [`CodemodeSandboxBase`](../../codemode/vm-execution.md#symbol-codemodesandboxbase), [`Context`](../../kit/context/index.md#symbol-context).

## Symbol `createCodemodeExtension`

Kind: function.

[Source declaration](../../../../../packages/tools/src/codemode/execute-code.ts#L879).

```ts
export declare function createCodemodeExtension(options?: CodemodeToolOptions): Extension;
```

Referenced declarations: [`CodemodeToolOptions`](execute-code.md#symbol-codemodetooloptions), [`Extension`](../../agent/extensions/agent-extension.md#symbol-extension).

## Symbol `createCodemodeTool`

Kind: function.

[Source declaration](../../../../../packages/tools/src/codemode/execute-code.ts#L859).

```ts
export declare function createCodemodeTool(options?: CodemodeToolOptions): ToolRegistration<Type.TObject<{
	code: Type.TString;
}>, CodemodeToolDetails, JsonValue, Type.TSchema>;
```

Referenced declarations: [`CodemodeToolDetails`](script-history.md#symbol-codemodetooldetails), [`CodemodeToolOptions`](execute-code.md#symbol-codemodetooloptions), [`JsonValue`](../../kit/json.md#symbol-jsonvalue), [`ToolRegistration`](../../agent/tools/tool-execution.md#symbol-toolregistration).

## Symbol `parameters`

Kind: value.

[Source declaration](../../../../../packages/tools/src/codemode/execute-code.ts#L73).

```ts
declare const parameters: Type.TObject<{
	code: Type.TString;
}>;
```
