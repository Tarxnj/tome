import type { JsonObject } from "../message-types.ts";
export interface DiagnosticErrorInfo {
	name?: string | undefined;
	message: string;
	stack?: string;
	code?: string | number;
}
export interface AssistantMessageDiagnostic {
	type: string;
	timestamp: number;
	error?: DiagnosticErrorInfo;
	details?: JsonObject;
}
function isError(value: unknown): value is Error {
	try {
		return value instanceof Error;
	} catch {
		// A revoked proxy cannot report its prototype.
		return false;
	}
}
function read(error: Error, key: "name" | "message" | "stack" | "code"): unknown {
	try {
		return Reflect.get(error, key);
	} catch {
		// Some SDKs compute these lazily, even after the request has closed.
		return undefined;
	}
}
function text(value: unknown) {
	return typeof value === "string" ? value : undefined;
}
function describe(error: Error, name: string | undefined) {
	return text(read(error, "message")) || name || "Error";
}
export function formatThrownValue(value: unknown): string {
	if (isError(value)) return describe(value, text(read(value, "name")));
	try {
		return String(value);
	} catch {
		try {
			return Object.prototype.toString.call(value);
		} catch {
			return "Unprintable value";
		}
	}
}
export function extractDiagnosticError(error: unknown): DiagnosticErrorInfo {
	if (!isError(error)) return { name: "ThrownValue", message: formatThrownValue(error) };
	const name = text(read(error, "name")) || undefined;
	const stack = text(read(error, "stack"));
	const info: DiagnosticErrorInfo = {
		name,
		message: describe(error, name),
		...(stack !== undefined && { stack }),
	};
	const code = read(error, "code");
	if (typeof code === "number" || typeof code === "string") info.code = code;
	return info;
}
export function createAssistantMessageDiagnostic(
	type: string,
	error: unknown,
	details?: JsonObject,
): AssistantMessageDiagnostic {
	return {
		type,
		timestamp: Date.now(),
		error: extractDiagnosticError(error),
		...(details !== undefined && { details }),
	};
}
export function appendAssistantMessageDiagnostic<T extends { diagnostics?: AssistantMessageDiagnostic[] }>(
	message: T,
	diagnostic: AssistantMessageDiagnostic,
): void {
	message.diagnostics = [...(message.diagnostics ?? []), diagnostic];
}
