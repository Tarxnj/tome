# packages/tools/src/codemode/execute-code.ts

[API index](../../../README.md)

Source: [`packages/tools/src/codemode/execute-code.ts`](../../../../../packages/tools/src/codemode/execute-code.ts).

## Symbol `CODEMODE_MODULE_VERSION`

Kind: value.

[Source declaration](../../../../../packages/tools/src/codemode/execute-code.ts#L53).

```ts
declare const CODEMODE_MODULE_VERSION = 2;
```

## Symbol `CODEMODE_STORE_STATE_NS`

Kind: value.

[Source declaration](../../../../../packages/tools/src/codemode/execute-code.ts#L55).

```ts
declare const CODEMODE_STORE_STATE_NS = "tome.codemode.store";
```

## Symbol `CODEMODE_TOOL_NAME`

Kind: value.

[Source declaration](../../../../../packages/tools/src/codemode/execute-code.ts#L54).

```ts
declare const CODEMODE_TOOL_NAME = "codemode";
```

## Symbol `CodemodeGlobal`

Kind: type.

[Source declaration](../../../../../packages/tools/src/codemode/execute-code.ts#L113).

```ts
export type CodemodeGlobal = {
	readonly name: string;
	readonly spread?: boolean;
	execute(args: unknown, api: ToolExecutionApi, context: Context): Promise<JsonValue | undefined>;
};
```

Referenced declarations: [`Context`](../../core/context/index.md#symbol-context), [`JsonValue`](../../core/engine/parse-json.md#symbol-jsonvalue), [`ToolExecutionApi`](../../agent/tools/tool-execution.md#symbol-toolexecutionapi).

## Symbol `CodemodeNestedCall`

Kind: type.

[Source declaration](../../../../../packages/tools/src/codemode/execute-code.ts#L96).

```ts
export type CodemodeNestedCall = {
	id: number;
	name: string;
	args: string;
	status: "running" | "ok" | "error" | "cancelled";
	durationMs?: number;
	details?: JsonValue;
	subject?: JsonObject;
	outputPreview?: string;
	error?: string;
};
```

Referenced declarations: [`JsonObject`](../../core/engine/parse-json.md#symbol-jsonobject), [`JsonValue`](../../core/engine/parse-json.md#symbol-jsonvalue).

## Symbol `CodemodeToolDetails`

Kind: type.

[Source declaration](../../../../../packages/tools/src/codemode/execute-code.ts#L108).

```ts
export type CodemodeToolDetails = {
	readonly calls: readonly CodemodeNestedCall[];
	readonly fullOutputPath?: string;
};
```

Referenced declarations: [`CodemodeNestedCall`](execute-code.md#symbol-codemodenestedcall).

## Symbol `CodemodeToolInput`

Kind: type.

[Source declaration](../../../../../packages/tools/src/codemode/execute-code.ts#L123).

```ts
export type CodemodeToolInput = Static<typeof parameters>;
```

Referenced declarations: [`parameters`](execute-code.md#symbol-parameters).

## Symbol `CodemodeToolOptions`

Kind: type.

[Source declaration](../../../../../packages/tools/src/codemode/execute-code.ts#L125).

```ts
export type CodemodeToolOptions = {
	readonly sandbox?: CodemodeSandboxBase | (() => CodemodeSandboxBase);
	readonly timeoutMs?: number;
	readonly memoryLimitBytes?: number;
	readonly maxOutputTokens?: number;
	readonly inlineBudget?: number;
	readonly includeDetails?: readonly string[];
	/** Save up to 500 characters of successful text output for these nested tools. */
	readonly previewOutput?: readonly string[];
	readonly models?: boolean;
	readonly globals?: readonly CodemodeGlobal[];
};
```

Referenced declarations: [`CodemodeGlobal`](execute-code.md#symbol-codemodeglobal), [`CodemodeSandboxBase`](../../codemode/vm-execution.md#symbol-codemodesandboxbase).

## Symbol `createCodemodeExtension`

Kind: function.

[Source declaration](../../../../../packages/tools/src/codemode/execute-code.ts#L1048).

```ts
export declare function createCodemodeExtension(options?: CodemodeToolOptions): Extension;
```

Referenced declarations: [`CodemodeToolOptions`](execute-code.md#symbol-codemodetooloptions), [`Extension`](../../agent/extensions/agent-extension.md#symbol-extension).

## Symbol `createCodemodeTool`

Kind: function.

[Source declaration](../../../../../packages/tools/src/codemode/execute-code.ts#L1030).

```ts
export declare function createCodemodeTool(options?: CodemodeToolOptions): ToolRegistration<Type.TObject<{
	code: Type.TString;
}>, CodemodeToolDetails, JsonValue, Type.TSchema>;
```

Referenced declarations: [`CodemodeToolDetails`](execute-code.md#symbol-codemodetooldetails), [`CodemodeToolOptions`](execute-code.md#symbol-codemodetooloptions), [`JsonValue`](../../core/engine/parse-json.md#symbol-jsonvalue), [`ToolRegistration`](../../agent/tools/tool-execution.md#symbol-toolregistration).

## Symbol `parameters`

Kind: value.

[Source declaration](../../../../../packages/tools/src/codemode/execute-code.ts#L119).

```ts
declare const parameters: Type.TObject<{
	code: Type.TString;
}>;
```
