# packages/tools/src/coding/read.ts

[API index](../../../README.md)

Source: [`packages/tools/src/coding/read.ts`](../../../../../packages/tools/src/coding/read.ts).

## Symbol `ReadToolDetails`

Kind: type.

[Source declaration](../../../../../packages/tools/src/coding/read.ts#L32).

```ts
export type ReadToolDetails = {
	truncation?: Omit<TruncationResult, "content">;
	/** The model used for this read, for UI display without changing later model requests. */
	imageUnsupportedByModel?: string;
};
```

Referenced declarations: [`TruncationResult`](../../kit/output.md#symbol-truncationresult).

## Symbol `ReadToolInput`

Kind: type.

[Source declaration](../../../../../packages/tools/src/coding/read.ts#L31).

```ts
export type ReadToolInput = Static<typeof parameters>;
```

Referenced declarations: [`parameters`](read.md#symbol-parameters).

## Symbol `ReadToolOptions`

Kind: type.

[Source declaration](../../../../../packages/tools/src/coding/read.ts#L37).

```ts
export type ReadToolOptions = FileToolOptions & TruncationOptions & {
	readonly images?: ImageProcessor;
};
```

Referenced declarations: [`FileToolOptions`](tool-paths.md#symbol-filetooloptions), [`ImageProcessor`](../../images/processor.md#symbol-imageprocessor), [`TruncationOptions`](../../kit/output.md#symbol-truncationoptions).

## Symbol `createReadTool`

Kind: function.

[Source declaration](../../../../../packages/tools/src/coding/read.ts#L188).

```ts
export declare function createReadTool(options?: ReadToolOptions): import("@tome/agent").ToolRegistration<Type.TObject<{
	path: Type.TString;
	offset: Type.TOptional<Type.TNumber>;
	limit: Type.TOptional<Type.TNumber>;
}>, ReadToolDetails, never, Type.TUnion<[Type.TString, Type.TObject<{
	type: Type.TLiteral<"image">;
	data: Type.TString;
	mimeType: Type.TString;
}>]>>;
```

Referenced declarations: [`ReadToolDetails`](read.md#symbol-readtooldetails), [`ReadToolOptions`](read.md#symbol-readtooloptions), [`ToolRegistration`](../../agent/tools/tool-execution.md#symbol-toolregistration).

## Symbol `parameters`

Kind: value.

[Source declaration](../../../../../packages/tools/src/coding/read.ts#L21).

```ts
declare const parameters: Type.TObject<{
	path: Type.TString;
	offset: Type.TOptional<Type.TNumber>;
	limit: Type.TOptional<Type.TNumber>;
}>;
```
