# packages/ai/src/utils/string-enum.ts

[API index](../../../README.md)

Source: [`packages/ai/src/utils/string-enum.ts`](../../../../../packages/ai/src/utils/string-enum.ts).

## Symbol `StringEnum`

Kind: function.

[Source declaration](../../../../../packages/ai/src/utils/string-enum.ts#L3).

```ts
export declare function StringEnum<T extends readonly string[]>(values: T, options?: {
	description?: string;
	default?: T[number];
}): TUnsafe<T[number]>;
```
