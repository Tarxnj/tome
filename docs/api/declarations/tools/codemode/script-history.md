# packages/tools/src/codemode/script-history.ts

[API index](../../../README.md)

Source: [`packages/tools/src/codemode/script-history.ts`](../../../../../packages/tools/src/codemode/script-history.ts).

## Symbol `CodemodeNestedCall`

Kind: type.

[Source declaration](../../../../../packages/tools/src/codemode/script-history.ts#L7).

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

Referenced declarations: [`JsonObject`](../../spine/json.md#symbol-jsonobject), [`JsonValue`](../../spine/json.md#symbol-jsonvalue).

## Symbol `CodemodeToolDetails`

Kind: type.

[Source declaration](../../../../../packages/tools/src/codemode/script-history.ts#L19).

```ts
export type CodemodeToolDetails = {
	readonly calls: readonly CodemodeNestedCall[];
	readonly fullOutputPath?: string;
};
```

Referenced declarations: [`CodemodeNestedCall`](script-history.md#symbol-codemodenestedcall).
