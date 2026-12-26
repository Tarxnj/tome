import { Type, type TSchema } from "typebox";
import { Check } from "typebox/value";
import { isJsonObject } from "../../internal/is-record.ts";
import { isTokenCount, isUsageNumber } from "../../internal/usage.ts";
import { UsageSchema } from "../../providers/model-schema.ts";
import type { TomeMessagesEvent } from "./messages.ts";

const text = Type.String();
const terminal = {
	usage: UsageSchema,
	responseId: Type.Optional(text),
	responseModel: Type.Optional(text),
	providerThinkingLevel: Type.Optional(text),
	rewrite: Type.Optional(
		Type.Object({
			policyId: text,
			policyVersion: Type.Number(),
			changed: Type.Boolean(),
			tokenCountChange: Type.Number(),
			messageCountChange: Type.Number(),
			systemPromptChanged: Type.Boolean(),
		}),
	),
};
const end = { content: text, contentSignature: Type.Optional(text) };
const delta = Type.Object({ delta: text });
const frames = {
	start: Type.Object({}),
	text_start: Type.Object({}),
	thinking_start: Type.Object({}),
	toolcall_start: Type.Object({ id: text, toolName: text }),
	text_delta: delta,
	thinking_delta: delta,
	toolcall_delta: delta,
	text_end: Type.Object(end),
	thinking_end: Type.Object({ ...end, redacted: Type.Optional(Type.Boolean()) }),
	toolcall_end: Type.Object({
		toolCall: Type.Object({
			type: Type.Literal("toolCall"),
			id: text,
			name: text,
			arguments: Type.Unknown(),
			thoughtSignature: Type.Optional(text),
			namespace: Type.Optional(text),
			argumentsError: Type.Optional(text),
		}),
	}),
	done: Type.Object({ ...terminal, reason: Type.Enum(["stop", "length", "toolUse"]) }),
	error: Type.Object({ ...terminal, reason: Type.Enum(["error", "aborted"]), errorMessage: Type.Optional(text) }),
} satisfies Record<TomeMessagesEvent["type"], TSchema>;

function knownType(type: unknown): type is keyof typeof frames {
	return typeof type === "string" && Object.hasOwn(frames, type);
}

function validFrame(value: unknown): value is TomeMessagesEvent {
	if (!value || typeof value !== "object" || !("type" in value) || !knownType(value.type)) return false;
	const { type } = value;
	if (type !== "start" && type !== "done" && type !== "error") {
		if (!("contentIndex" in value) || typeof value.contentIndex !== "number")
			throw new Error("Invalid contentIndex in tome-messages event");
	}
	if (type === "toolcall_end") return Check(frames.toolcall_end, value) && isJsonObject(value.toolCall.arguments);
	return Check(frames[type], value);
}

export function readMessageEvent(text: string): TomeMessagesEvent | null {
	const value: unknown = JSON.parse(text);
	if (value === null) return null;
	if (!validFrame(value)) throw new Error("Invalid tome-messages event");
	if (value.type === "done" || value.type === "error") {
		if (
			Object.values(value.usage).some((field) => typeof field === "number" && !isTokenCount(field)) ||
			Object.values(value.usage.cost).some((field) => typeof field === "number" && !isUsageNumber(field))
		)
			throw new Error("Invalid tome-messages usage");
	}
	return value;
}
