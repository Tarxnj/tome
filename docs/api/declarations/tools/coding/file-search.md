# packages/tools/src/coding/file-search.ts

[API index](../../../README.md)

Source: [`packages/tools/src/coding/file-search.ts`](../../../../../packages/tools/src/coding/file-search.ts).

## Symbol `FindToolInput`

Kind: type.

[Source declaration](../../../../../packages/tools/src/coding/file-search.ts#L52).

```ts
export type FindToolInput = Static<typeof find>;
```

Referenced declarations: [`find`](file-search.md#symbol-find).

## Symbol `GrepToolInput`

Kind: type.

[Source declaration](../../../../../packages/tools/src/coding/file-search.ts#L53).

```ts
export type GrepToolInput = Static<typeof grep>;
```

Referenced declarations: [`grep`](file-search.md#symbol-grep).

## Symbol `LsToolInput`

Kind: type.

[Source declaration](../../../../../packages/tools/src/coding/file-search.ts#L51).

```ts
export type LsToolInput = Static<typeof ls>;
```

Referenced declarations: [`ls`](file-search.md#symbol-ls).

## Symbol `createFindTool`

Kind: function.

[Source declaration](../../../../../packages/tools/src/coding/file-search.ts#L331).

```ts
export declare function createFindTool(options?: FileToolOptions): import("@tome/agent").ToolRegistration<Type.TObject<{
	query: Type.TString;
	path: Type.TOptional<Type.TString>;
	maxResults: Type.TOptional<Type.TInteger>;
}>, import("@tome/kit/json").JsonValue, import("@tome/kit/json").JsonValue, Type.TSchema>;
```

Referenced declarations: [`FileToolOptions`](tool-paths.md#symbol-filetooloptions), [`JsonValue`](../../kit/json.md#symbol-jsonvalue), [`ToolRegistration`](../../agent/tools/tool-execution.md#symbol-toolregistration).

## Symbol `createGrepTool`

Kind: function.

[Source declaration](../../../../../packages/tools/src/coding/file-search.ts#L311).

```ts
export declare function createGrepTool(options?: FileToolOptions): import("@tome/agent").ToolRegistration<Type.TObject<{
	pattern: Type.TString;
	literal: Type.TOptional<Type.TBoolean>;
	caseSensitive: Type.TOptional<Type.TBoolean>;
	glob: Type.TOptional<Type.TString>;
	contextLines: Type.TOptional<Type.TInteger>;
	path: Type.TOptional<Type.TString>;
	maxResults: Type.TOptional<Type.TInteger>;
}>, import("@tome/kit/json").JsonValue, import("@tome/kit/json").JsonValue, Type.TSchema>;
```

Referenced declarations: [`FileToolOptions`](tool-paths.md#symbol-filetooloptions), [`JsonValue`](../../kit/json.md#symbol-jsonvalue), [`ToolRegistration`](../../agent/tools/tool-execution.md#symbol-toolregistration).

## Symbol `createLsTool`

Kind: function.

[Source declaration](../../../../../packages/tools/src/coding/file-search.ts#L342).

```ts
export declare function createLsTool(options?: FileToolOptions): import("@tome/agent").ToolRegistration<Type.TObject<{
	path: Type.TOptional<Type.TString>;
}>, import("@tome/kit/json").JsonValue, import("@tome/kit/json").JsonValue, Type.TSchema>;
```

Referenced declarations: [`FileToolOptions`](tool-paths.md#symbol-filetooloptions), [`JsonValue`](../../kit/json.md#symbol-jsonvalue), [`ToolRegistration`](../../agent/tools/tool-execution.md#symbol-toolregistration).

## Symbol `find`

Kind: value.

[Source declaration](../../../../../packages/tools/src/coding/file-search.ts#L28).

```ts
declare const find: Type.TObject<{
	query: Type.TString;
	path: Type.TOptional<Type.TString>;
	maxResults: Type.TOptional<Type.TInteger>;
}>;
```

## Symbol `grep`

Kind: value.

[Source declaration](../../../../../packages/tools/src/coding/file-search.ts#L33).

```ts
declare const grep: Type.TObject<{
	pattern: Type.TString;
	literal: Type.TOptional<Type.TBoolean>;
	caseSensitive: Type.TOptional<Type.TBoolean>;
	glob: Type.TOptional<Type.TString>;
	contextLines: Type.TOptional<Type.TInteger>;
	path: Type.TOptional<Type.TString>;
	maxResults: Type.TOptional<Type.TInteger>;
}>;
```

## Symbol `ls`

Kind: value.

[Source declaration](../../../../../packages/tools/src/coding/file-search.ts#L27).

```ts
declare const ls: Type.TObject<{
	path: Type.TOptional<Type.TString>;
}>;
```
