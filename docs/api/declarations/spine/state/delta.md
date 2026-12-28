# packages/spine/src/state/delta.ts

[API index](../../../README.md)

Source: [`packages/spine/src/state/delta.ts`](../../../../../packages/spine/src/state/delta.ts).

## Symbol `JsonDiffOptions`

Kind: interface.

[Source declaration](../../../../../packages/spine/src/state/delta.ts#L7).

```ts
export interface JsonDiffOptions {
	/** Send string replacements as splices when both endpoints support UTF-16 offsets. */
	text?: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `text` | [Source](../../../../../packages/spine/src/state/delta.ts#L9) |

## Symbol `JsonEdit`

Kind: type.

[Source declaration](../../../../../packages/spine/src/state/delta.ts#L4).

```ts
export type JsonEdit = [
	"set",
	Path,
	JsonValue
] | ["remove", Path] | ["splice", Path, number, number, JsonValue[] | string];
```

Referenced declarations: [`JsonValue`](../json.md#symbol-jsonvalue), [`Path`](delta.md#symbol-path).

## Symbol `Path`

Kind: type.

[Source declaration](../../../../../packages/spine/src/state/delta.ts#L3).

```ts
type Path = (string | number)[];
```

## Symbol `applyDelta`

Kind: function.

[Source declaration](../../../../../packages/spine/src/state/delta.ts#L128).

```ts
export declare function applyDelta(base: unknown, edits: unknown): JsonValue;
```

Referenced declarations: [`JsonValue`](../json.md#symbol-jsonvalue).

## Symbol `diffJson`

Kind: function.

[Source declaration](../../../../../packages/spine/src/state/delta.ts#L78).

```ts
export declare function diffJson(before: unknown, after: unknown, options?: JsonDiffOptions): JsonEdit[];
```

Referenced declarations: [`JsonDiffOptions`](delta.md#symbol-jsondiffoptions), [`JsonEdit`](delta.md#symbol-jsonedit).

## Symbol `mergeJson`

Kind: function.

[Source declaration](../../../../../packages/spine/src/state/delta.ts#L191).

```ts
export declare function mergeJson(base: unknown, proposed: unknown, stored: unknown, { overlap }?: {
	overlap?: "reject" | "coalesce";
}): JsonValue | undefined;
```

Referenced declarations: [`JsonValue`](../json.md#symbol-jsonvalue).
