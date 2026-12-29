import type { ToolExecutionResult } from "@tome/agent";
import type { CodemodeOutcome } from "@tome/codemode";
import { copyJson, isRecord, type JsonObject, type JsonValue } from "@tome/kit/json";
import { Type } from "typebox";
import { Check } from "typebox/value";
import type { Catalog } from "./script-calls.ts";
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

export type CodemodeToolDetails = {
	readonly calls: readonly CodemodeNestedCall[];
	readonly fullOutputPath?: string;
};

export type StartState = Catalog & {
	readonly version: number | string;
	readonly startedAt: number;
	readonly seed: number;
	fingerprint?: string;
	readonly deadline?: number;
	readonly memoryLimitBytes?: number;
	readonly globals: { readonly name: string; readonly spread: boolean }[];
	readonly maxOutputTokens: number;
	readonly store: Record<string, JsonValue>;
};

export type CallDelivery = {
	readonly id: number;
	readonly at: number;
	issuedAfter?: number;
	readonly global?: { readonly name: string; readonly args?: unknown; readonly outcome: CodemodeOutcome };
};

export type JournalState = {
	entries: CallDelivery[];
	firstIssued?: number;
};

const text = Type.String(),
	flag = Type.Boolean(),
	count = Type.Integer({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
	time = Type.Number();
const optional = Type.Optional,
	object = Type.Record(Type.String(), Type.Unknown());
const startSchema = Type.Object({
	version: Type.Union([count, text]),
	startedAt: time,
	seed: count,
	fingerprint: optional(text),
	deadline: optional(time),
	memoryLimitBytes: optional(Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER })),
	globals: Type.Array(Type.Object({ name: text, spread: flag })),
	tools: Type.Array(
		Type.Object({
			name: text,
			jsName: text,
			description: text,
			hidden: optional(Type.Literal(true)),
			structured: optional(Type.Literal(true)),
		}),
	),
	namespaces: Type.Array(
		Type.Object({
			name: text,
			description: text,
			tools: Type.Array(text),
			pending: optional(flag),
			instructions: optional(text),
		}),
	),
	maxOutputTokens: time,
	store: object,
});
const journalSchema = Type.Object({
	firstIssued: optional(count),
	entries: Type.Array(
		Type.Object({
			id: Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }),
			at: time,
			issuedAfter: optional(count),
			global: optional(
				Type.Object({
					name: text,
					args: optional(Type.Unknown()),
					outcome: Type.Union([
						Type.Object({ ok: Type.Literal(true), value: optional(Type.Unknown()) }),
						Type.Object({ ok: Type.Literal(false), message: text, properties: optional(object) }),
					]),
				}),
			),
		}),
	),
});
const content = Type.Union([
	Type.Object({ type: Type.Literal("text"), text }),
	Type.Object({ type: Type.Literal("image"), data: text, mimeType: text }),
]);
const resultSchema = Type.Object(
	{
		output: Type.Array(content),
		isError: flag,
		details: Type.Object({
			calls: Type.Array(
				Type.Object({
					id: count,
					name: text,
					args: text,
					status: Type.Union([Type.Literal("ok"), Type.Literal("error"), Type.Literal("cancelled")]),
					durationMs: optional(time),
					details: optional(Type.Unknown()),
					subject: optional(object),
					outputPreview: optional(text),
					error: optional(text),
				}),
			),
			fullOutputPath: optional(text),
		}),
		diagnostics: optional(Type.Array(Type.Object({ severity: Type.Literal("warn"), code: text, message: text }))),
	},
	{ additionalProperties: false },
);

function isStart(value: unknown): value is StartState {
	return Check(startSchema, value);
}
function isJournal(value: unknown): value is JournalState {
	return Check(journalSchema, value);
}
function isResult(value: unknown): value is ToolExecutionResult<CodemodeToolDetails> {
	return Check(resultSchema, value);
}

// The host can return an earlier writer's record even on put. Validate before using it.
export function readStart(raw: unknown): StartState {
	const value = copyJson(raw);
	if (!isStart(value)) throw new TypeError("Invalid saved Code Mode start");
	return value;
}
export function readJournal(raw: unknown, hasStart: boolean): JournalState {
	if (raw === undefined) return { entries: [] };
	const value = copyJson(raw);
	if (!hasStart || !isJournal(value)) throw new TypeError("Invalid saved Code Mode journal");
	const ids = new Set(value.entries.map((entry) => entry.id));
	if (ids.size !== value.entries.length) throw new TypeError("Invalid saved Code Mode journal with duplicate calls");
	return value;
}
export function readResult(raw: unknown): ToolExecutionResult<CodemodeToolDetails> {
	const value = copyJson(raw);
	if (!isResult(value)) throw new TypeError("Invalid saved Code Mode result");
	return value;
}
export function readStore(raw: unknown) {
	if (raw === undefined) return {};
	const value = copyJson(raw);
	if (!isRecord(value)) throw new TypeError("Invalid saved Code Mode store");
	return value;
}
