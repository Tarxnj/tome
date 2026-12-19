import { Type } from "typebox";
import { Check } from "typebox/value";
import type { JsonObject } from "../../message-types.ts";

const text = Type.String();
const count = Type.Optional(Type.Integer({ minimum: 0 }));
const index = Type.Integer({ minimum: 0 });
const interaction = Type.Object({
	status: text,
	id: Type.Optional(text),
	usage: Type.Optional(
		Type.Object({
			total_cached_tokens: count,
			total_input_tokens: count,
			total_thought_tokens: count,
			total_output_tokens: count,
			total_tokens: count,
		}),
	),
});
const step = Type.Object({
	type: text,
	signature: Type.Optional(text),
	id: Type.Optional(text),
	name: Type.Optional(text),
	arguments: Type.Optional(Type.Record(text, Type.Unknown())),
});
const delta = Type.Object({
	type: text,
	text: Type.Optional(text),
	signature: Type.Optional(text),
	arguments: Type.Optional(text),
	content: Type.Optional(Type.Object({ type: text, text: Type.Optional(text) })),
});
const start = Type.Object({ event_type: Type.Literal("step.start"), index, step });
const change = Type.Object({ event_type: Type.Literal("step.delta"), index, delta });
const stop = Type.Object({ event_type: Type.Literal("step.stop"), index });
const complete = Type.Object({ event_type: Type.Literal("interaction.completed"), interaction });
const failure = Type.Object({
	event_type: Type.Literal("error"),
	error: Type.Optional(Type.Object({ message: Type.Optional(text) })),
});

function argumentsObject(value: unknown): value is JsonObject {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

// Read only the fields used by this adapter. Other provider events still reach the raw event hook.
export function readInteractionEvent(value: unknown) {
	if (!value || typeof value !== "object" || !("event_type" in value) || typeof value.event_type !== "string")
		throw new Error("Invalid interaction event");
	switch (value.event_type) {
		case "step.start":
			if (Check(start, value)) {
				const args = value.step.arguments;
				if (args === undefined || argumentsObject(args))
					return { ...value, step: { ...value.step, arguments: args } };
			}
			break;
		case "step.delta":
			if (Check(change, value)) return value;
			break;
		case "step.stop":
			if (Check(stop, value)) return value;
			break;
		case "interaction.completed":
			if (Check(complete, value)) return value;
			break;
		case "error":
			if (Check(failure, value)) return value;
			break;
		default:
			return undefined;
	}
	throw new Error("Invalid interaction event");
}
