# packages/tools/src/coding/edit.ts

[API index](../../../README.md)

Source: [`packages/tools/src/coding/edit.ts`](../../../../../packages/tools/src/coding/edit.ts).

## Symbol `EditToolDetails`

Kind: type.

[Source declaration](../../../../../packages/tools/src/coding/edit.ts#L26).

```ts
export type EditToolDetails = {
	path: string;
	diff: string;
	patch: string;
	firstChangedLine?: number;
};
```

## Symbol `EditToolInput`

Kind: type.

[Source declaration](../../../../../packages/tools/src/coding/edit.ts#L25).

```ts
export type EditToolInput = Static<typeof parameters>;
```

Referenced declarations: [`parameters`](edit.md#symbol-parameters).

## Symbol `createEditTool`

Kind: function.

[Source declaration](../../../../../packages/tools/src/coding/edit.ts#L57).

```ts
export declare function createEditTool(): import("@tome/agent").ToolRegistration<Type.TObject<{
	path: Type.TString;
	edits: Type.TArray<Type.TObject<{
		oldText: Type.TString;
		newText: Type.TString;
	}>>;
}>, EditToolDetails, import("@tome/spine/json").JsonValue, Type.TSchema>;
```

Referenced declarations: [`EditToolDetails`](edit.md#symbol-edittooldetails), [`JsonValue`](../../spine/json.md#symbol-jsonvalue), [`ToolRegistration`](../../agent/tools/tool-execution.md#symbol-toolregistration).

## Symbol `parameters`

Kind: value.

[Source declaration](../../../../../packages/tools/src/coding/edit.ts#L10).

```ts
declare const parameters: Type.TObject<{
	path: Type.TString;
	edits: Type.TArray<Type.TObject<{
		oldText: Type.TString;
		newText: Type.TString;
	}>>;
}>;
```
