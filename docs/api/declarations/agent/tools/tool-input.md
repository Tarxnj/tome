# packages/agent/src/tools/tool-input.ts

[API index](../../../README.md)

Source: [`packages/agent/src/tools/tool-input.ts`](../../../../../packages/agent/src/tools/tool-input.ts).

## Symbol `ToolWake`

Kind: type.

[Source declaration](../../../../../packages/agent/src/tools/tool-input.ts#L31).

```ts
export type ToolWake = WakeData<JsonValue>;
```

Referenced declarations: [`JsonValue`](../../spine/json.md#symbol-jsonvalue), [`WakeData`](tool-input.md#symbol-wakedata).

## Symbol `WakeData`

Kind: type.

[Source declaration](../../../../../packages/agent/src/tools/tool-input.ts#L17).

```ts
export type WakeData<T> = {
	readonly kind: "signal";
	readonly signal: string;
	readonly key: string;
	readonly value: T;
} | {
	readonly kind: "timeout";
} | {
	readonly kind: "children";
	readonly outcomes: readonly {
		readonly runId: string;
		readonly status: string;
		readonly value?: T;
		readonly error?: string;
	}[];
};
```
