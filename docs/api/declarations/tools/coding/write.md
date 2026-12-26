# packages/tools/src/coding/write.ts

[API index](../../../README.md)

Source: [`packages/tools/src/coding/write.ts`](../../../../../packages/tools/src/coding/write.ts).

## Symbol `WriteToolInput`

Kind: type.

[Source declaration](../../../../../packages/tools/src/coding/write.ts#L12).

```ts
export type WriteToolInput = Static<typeof parameters>;
```

Referenced declarations: [`parameters`](write.md#symbol-parameters).

## Symbol `createWriteTool`

Kind: function.

[Source declaration](../../../../../packages/tools/src/coding/write.ts#L14).

```ts
export declare function createWriteTool(): import("@tome/agent").ToolRegistration<Type.TObject<{
	path: Type.TString;
	content: Type.TString;
}>, import("@tome/spine/json").JsonValue, import("@tome/spine/json").JsonValue, Type.TSchema>;
```

Referenced declarations: [`JsonValue`](../../spine/json.md#symbol-jsonvalue), [`ToolRegistration`](../../agent/tools/tool-execution.md#symbol-toolregistration).

## Symbol `parameters`

Kind: value.

[Source declaration](../../../../../packages/tools/src/coding/write.ts#L8).

```ts
declare const parameters: Type.TObject<{
	path: Type.TString;
	content: Type.TString;
}>;
```
