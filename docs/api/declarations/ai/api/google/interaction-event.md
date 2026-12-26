# packages/ai/src/api/google/interaction-event.ts

[API index](../../../../README.md)

Source: [`packages/ai/src/api/google/interaction-event.ts`](../../../../../../packages/ai/src/api/google/interaction-event.ts).

## Symbol `readInteractionEvent`

Kind: function.

[Source declaration](../../../../../../packages/ai/src/api/google/interaction-event.ts#L45).

```ts
export declare function readInteractionEvent(value: unknown): {
	event_type: "step.delta";
	index: number;
	delta: {
		type: string;
		text?: string;
		signature?: string;
		arguments?: string;
		content?: {
			type: string;
			text?: string;
		};
	};
} | {
	event_type: "step.stop";
	index: number;
} | {
	event_type: "interaction.completed";
	interaction: {
		status: string;
		id?: string;
		usage?: {
			total_cached_tokens?: number;
			total_input_tokens?: number;
			total_thought_tokens?: number;
			total_output_tokens?: number;
			total_tokens?: number;
		};
	};
} | {
	event_type: "error";
	error?: {
		message?: string;
	};
} | {
	event_type: "step.start";
	index: number;
	step: {
		type: string;
		signature?: string;
		id?: string;
		name?: string;
		arguments: import("../../json-types.ts").JsonObject | undefined;
	};
} | undefined;
```

Referenced declarations: [`JsonObject`](../../json-types.md#symbol-jsonobject).
