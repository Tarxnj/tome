# packages/kit/src/state/delta.ts

[API index](../../../README.md)

Source: [`packages/kit/src/state/delta.ts`](../../../../../packages/kit/src/state/delta.ts).

## Symbol `CompactJsonEdit`

Kind: type.

[Source declaration](../../../../../packages/kit/src/state/delta.ts#L6).

```ts
export type CompactJsonEdit = JsonEdit | ["order", Path, number, number[]];
```

Referenced declarations: [`JsonEdit`](delta.md#symbol-jsonedit), [`Path`](delta.md#symbol-path).

## Symbol `JsonDiffOptions`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/state/delta.ts#L8).

```ts
export interface JsonDiffOptions {
	/** Send string replacements as splices when both endpoints support UTF-16 offsets. */
	text?: boolean;
	/** Both endpoints accept permutations and reuse of a previous path prefix. */
	compact?: boolean;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `text` | [Source](../../../../../packages/kit/src/state/delta.ts#L10) |
| `compact` | [Source](../../../../../packages/kit/src/state/delta.ts#L12) |

## Symbol `JsonEdit`

Kind: type.

[Source declaration](../../../../../packages/kit/src/state/delta.ts#L4).

```ts
export type JsonEdit = [
	"set",
	Path,
	JsonValue
] | ["remove", Path] | ["splice", Path, number, number, JsonValue[] | string];
```

Referenced declarations: [`JsonValue`](../json.md#symbol-jsonvalue), [`Path`](delta.md#symbol-path).

## Symbol `JsonSnapshot`

Kind: type.

[Source declaration](../../../../../packages/kit/src/state/delta.ts#L183).

```ts
export type JsonSnapshot = Exclude<JsonValue, object> | readonly JsonSnapshot[] | {
	readonly [key: string]: JsonSnapshot;
};
```

Referenced declarations: [`JsonValue`](../json.md#symbol-jsonvalue).

## Symbol `Path`

Kind: type.

[Source declaration](../../../../../packages/kit/src/state/delta.ts#L3).

```ts
type Path = (string | number)[];
```

## Symbol `applyDelta`

Kind: function.

[Source declaration](../../../../../packages/kit/src/state/delta.ts#L247).

```ts
export declare function applyDelta(base: unknown, edits: unknown): JsonValue;

export declare function applyDelta(base: unknown, edits: unknown, options: {
	immutable: boolean;
}): JsonSnapshot;
```

Referenced declarations: [`JsonSnapshot`](delta.md#symbol-jsonsnapshot), [`JsonValue`](../json.md#symbol-jsonvalue).

## Symbol `diffJson`

Kind: function.

[Source declaration](../../../../../packages/kit/src/state/delta.ts#L126).

```ts
export declare function diffJson(before: unknown, after: unknown, options?: JsonDiffOptions & {
	compact?: false;
}): JsonEdit[];

export declare function diffJson(before: unknown, after: unknown, options?: JsonDiffOptions): CompactJsonEdit[];
```

Referenced declarations: [`CompactJsonEdit`](delta.md#symbol-compactjsonedit), [`JsonDiffOptions`](delta.md#symbol-jsondiffoptions), [`JsonEdit`](delta.md#symbol-jsonedit).

## Symbol `mergeJson`

Kind: function.

[Source declaration](../../../../../packages/kit/src/state/delta.ts#L319).

```ts
export declare function mergeJson(base: unknown, proposed: unknown, stored: unknown, { overlap }?: {
	overlap?: "reject" | "coalesce";
}): JsonValue | undefined;
```

Referenced declarations: [`JsonValue`](../json.md#symbol-jsonvalue).
