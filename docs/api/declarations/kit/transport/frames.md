# packages/kit/src/transport/frames.ts

[API index](../../../README.md)

Source: [`packages/kit/src/transport/frames.ts`](../../../../../packages/kit/src/transport/frames.ts).

## Symbol `LiveFrame`

Kind: type.

[Source declaration](../../../../../packages/kit/src/transport/frames.ts#L4).

```ts
export type LiveFrame = {
	kind: "snapshot";
	token: string;
	value: JsonValue;
} | {
	kind: "delta";
	token: string;
	base: string;
	edits: CompactJsonEdit[];
};
```

Referenced declarations: [`CompactJsonEdit`](../state/delta.md#symbol-compactjsonedit), [`JsonValue`](../json.md#symbol-jsonvalue).

## Symbol `LivePublisher`

Kind: interface.

[Source declaration](../../../../../packages/kit/src/transport/frames.ts#L8).

```ts
export interface LivePublisher {
	/** Supply only the current authorized projection. Scope identifies the caller, resource and view. */
	frame(scope: string, value: unknown, after?: string, options?: JsonDiffOptions): LiveFrame;
	clear(scope?: string): void;
}
```

### Members

Private members are omitted. Public and protected declarations retain their TypeScript modifiers.

| Member | Declaration |
| --- | --- |
| `frame` | [Source](../../../../../packages/kit/src/transport/frames.ts#L10) |
| `clear` | [Source](../../../../../packages/kit/src/transport/frames.ts#L11) |

Referenced declarations: [`JsonDiffOptions`](../state/delta.md#symbol-jsondiffoptions), [`LiveFrame`](frames.md#symbol-liveframe).
