import { NestedCallConflict } from "../errors.ts";
import { UsageSchema } from "@tome/ai/providers/model-schema";
import { copyJson, jsonEqual, isRecord, type JsonValue, type JsonObject } from "@tome/spine/json";
import { Type } from "typebox";
import { Check } from "typebox/value";
import { historySchemas } from "../store/history-validation.ts";
import type {
	NestedToolOutput,
	NestedToolStepResult,
	NestedToolGateResult,
	NestedToolGate,
	ExecToolResult,
} from "../execution/workflow-steps.ts";
import type { NestedToolExecutionResult, ToolControl } from "./tool-execution.ts";

export type NestedIntent = {
	readonly name: string;
	readonly namespace?: string;
	readonly requestedName?: string;
	readonly args: JsonValue;
	readonly arguments: JsonObject;
	readonly replay: "safe" | "unsafe";
	readonly invocationId: string;
	readonly usageKey?: string;
	readonly gate?: NestedToolGate;
};

function buildSchemas() {
	const { media, toolDiagnostics: diagnostics, id } = historySchemas();
	const text = Type.String(),
		flag = Type.Boolean(),
		optional = Type.Optional;
	const result = {
		kind: optional(Type.Never()),
		output: optional(media),
		usage: optional(UsageSchema),
		control: optional(
			Type.Object({
				handoff: optional(text),
				terminate: optional(flag),
				addTools: optional(Type.Array(text)),
			}),
		),
	};
	const toolResult = Type.Object({ ...result, isError: optional(flag), diagnostics: optional(diagnostics) });
	const child = Type.Object({
		result: toolResult,
		diagnostics,
		durationMs: Type.Number(),
		retained: Type.Object({ text, droppedBytes: id, droppedLines: id }),
	});
	const object = Type.Record(text, Type.Unknown());
	const literal = Type.Literal;
	const signals = Type.Array(Type.Object({ signal: text, key: text }));
	const sleep = Type.Union([
		Type.Object({ until: Type.Number(), signals: optional(signals) }),
		Type.Object({ until: optional(Type.Number()), signals: Type.Array(signals.items, { minItems: 1 }) }),
	]);
	const gate = Type.Object({ index: id, sleep, arguments: optional(object), registryToken: optional(text) });
	const policy = Type.Union([literal("any"), literal("allSettled"), literal("failFast")]);
	const wait = {
		runIds: Type.Array(text, { minItems: 1 }),
		until: optional(Type.Integer()),
		cancelRemaining: optional(flag),
	};
	const park = (name: string) => Type.Intersect([Type.Object({ kind: literal(name) }), sleep]);
	return {
		control: result.control,
		intent: Type.Object({
			name: text,
			namespace: optional(text),
			requestedName: optional(text),
			args: object,
			arguments: object,
			replay: Type.Union([literal("safe"), literal("unsafe")]),
			invocationId: Type.String({ minLength: 1 }),
			usageKey: optional(Type.String({ minLength: 1 })),
			gate: optional(gate),
		}),
		gate: Type.Union([
			Type.Object({ kind: literal("allow"), args: object }),
			Type.Object({ kind: literal("sleep"), args: object, gate, recheckKey: optional(text) }),
			Type.Object({ kind: literal("blocked"), result: toolResult }),
		]),
		step: Type.Union([
			Type.Object({ kind: literal("done"), value: child }),
			Type.Object({
				kind: literal("park"),
				park: Type.Union([
					park("sleep"),
					Type.Object({ kind: literal("wait"), ...wait, policy: optional(policy) }),
				]),
			}),
		]),
		exec: Type.Union([
			Type.Object({ kind: literal("done"), entryId: id, isError: flag, control: result.control }),
			park("park_sleep"),
			Type.Object({ kind: literal("park_wait"), ...wait, policy }),
		]),
		child,
		completed: Type.Object({
			...result,
			diagnostics,
			callId: text,
			isError: flag,
			durationMs: Type.Number(),
			structured: optional(flag),
			subject: optional(Type.Record(text, Type.Unknown())),
		}),
	};
}
let schemas: ReturnType<typeof buildSchemas> | undefined;

function receiptSchemas() {
	schemas ??= buildSchemas();
	return schemas;
}

export function assertToolControl(value: unknown): asserts value is ToolControl | undefined {
	if (value !== undefined && !Check(receiptSchemas().control, value)) throw new TypeError("Invalid tool control.");
}

function isCompleted(value: unknown): value is NestedToolExecutionResult {
	return Check(receiptSchemas().completed, value);
}
function isChildOutput(value: unknown): value is NestedToolOutput {
	return Check(receiptSchemas().child, value);
}

type SavedToolRecords = {
	intent: NestedIntent;
	gate: NestedToolGateResult;
	step: NestedToolStepResult;
	exec: ExecToolResult;
};

function isReceipt<K extends keyof SavedToolRecords>(kind: K, value: unknown): value is SavedToolRecords[K] {
	return Check(receiptSchemas()[kind], value);
}

export function readToolRecord<K extends keyof SavedToolRecords>(
	kind: K,
	value: unknown,
): SavedToolRecords[K] | undefined {
	if (value === undefined) return;
	if (!isReceipt(kind, value)) throw new TypeError(`Invalid saved tool ${kind}`);
	return value;
}

// Engines may replay the committed result from another process. Only undefined means a cache miss.
export function readNestedReceipt(
	value: unknown,
	key: string,
	name: string,
	namespace: string | undefined,
	args: JsonValue,
): NestedToolExecutionResult {
	const saved = copyJson(value);
	const invalid = () => new TypeError(`Invalid saved result for nested call ${key}`);
	if (!isRecord(saved)) throw invalid();
	if (saved.name !== name || saved.namespace !== namespace || !jsonEqual(saved.args, args)) {
		throw new NestedCallConflict(key);
	}
	const result: unknown = saved.result;
	if (!isCompleted(result) || result.callId !== key) throw invalid();
	return result;
}

export function readNestedOutput(value: unknown): NestedToolOutput {
	const clean: unknown = copyJson(value, { omitUndefinedProperties: true });
	if (!isChildOutput(clean)) throw new TypeError("Invalid nested tool workflow result");
	return clean;
}
