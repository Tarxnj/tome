import { isRecord } from "@tome/kit/json";
import { FileError, type FileChange, type ShellOutputInfo } from "../execution-env.ts";
import { fileCode, isCount, isSshMethod, type SshMethod } from "./ssh-results.ts";

export type SshRequest =
	{ id: number; op: "cancel" } | { id: number; op: SshMethod; cwd: string; handle?: number; args: unknown[] };
export type SshResponse =
	| { id: number; kind: "return"; value: unknown }
	| { id: number; kind: "change"; change: FileChange }
	| { id: number; kind: "output"; text: string; info: ShellOutputInfo }
	| { id: number; kind: "error"; error: Error };

function encodeValue(this: Record<string, unknown>, key: string, value: unknown) {
	// JSON turns NaN and infinity into null, which some operations treat as an omitted limit.
	if (typeof value === "number" && !Number.isFinite(value))
		throw new FileError("invalid", "SSH messages require finite numbers.");
	// Buffer.toJSON runs before the replacer. Check the source so ordinary data keeps its shape.
	if (isRecord(value) && value.type === "Buffer") {
		const source: unknown = Object.getOwnPropertyDescriptor(this, key)?.value;
		if (Buffer.isBuffer(source)) return { $bytes: source.toString("base64") };
	}
	if (value instanceof Uint8Array) return { $bytes: Buffer.from(value).toString("base64") };
	if (value instanceof Error) return { ...value, name: value.name, message: value.message };
	return value;
}

export function encodeSshMessage(message: SshRequest | SshResponse) {
	return `${JSON.stringify(message, encodeValue)}\n`;
}

function isHandle(value: unknown): value is number {
	return isCount(value) && value > 0;
}

function decodeFrame(line: string) {
	const value: unknown = JSON.parse(line, (_, item: unknown) => {
		if (!isRecord(item) || typeof item.$bytes !== "string" || Object.keys(item).length !== 1) return item;
		const bytes = Buffer.from(item.$bytes, "base64");
		if (bytes.toString("base64") !== item.$bytes) throw new TypeError("Invalid SSH byte encoding");
		return Uint8Array.from(bytes);
	});
	if (!isRecord(value) || !isHandle(value.id)) throw new TypeError("Invalid SSH message ID");
	return { id: value.id, frame: value };
}

export function decodeSshRequest(line: string): SshRequest {
	const { id, frame } = decodeFrame(line);
	const { op, cwd, args, handle } = frame;
	if (op === "cancel") return { id, op };
	if (
		!isSshMethod(op) ||
		typeof cwd !== "string" ||
		!Array.isArray(args) ||
		(handle !== undefined && !isHandle(handle))
	) {
		throw new TypeError("Invalid SSH environment request");
	}
	return { id, op, cwd, args, ...(handle === undefined ? {} : { handle }) };
}

function isOutputInfo(info: unknown): info is ShellOutputInfo {
	if (!isRecord(info) || (info.stream !== "stdout" && info.stream !== "stderr")) return false;
	const skip = info.skipped;
	return (
		skip === undefined ||
		(isRecord(skip) &&
			isCount(skip.bytes) &&
			isCount(skip.newlines) &&
			skip.newlines <= skip.bytes &&
			typeof skip.endsWithNewline === "boolean")
	);
}

export function decodeSshResponse(line: string): SshResponse {
	const { id, frame } = decodeFrame(line);
	const { kind, error, change, text, info } = frame;
	if (kind === "return") return { id, kind, value: frame.value };
	if (kind === "error" && isRecord(error) && typeof error.message === "string")
		return { id, kind, error: new Error(error.message) };
	if (kind === "output" && typeof text === "string" && isOutputInfo(info)) return { id, kind, text, info };
	if (kind === "change" && isRecord(change)) {
		if (change.kind === "overflow") return { id, kind, change: { kind: "overflow" } };
		if (
			change.kind === "paths" &&
			Array.isArray(change.paths) &&
			change.paths.every((path: unknown) => typeof path === "string")
		)
			return { id, kind, change: { kind: "paths", paths: change.paths } };
		if (change.kind === "failed" && isRecord(change.error) && typeof change.error.message === "string") {
			const failure = change.error;
			const path = typeof failure.path === "string" ? failure.path : undefined;
			return {
				id,
				kind,
				change: { kind: "failed", error: new FileError(fileCode(failure.code), change.error.message, path) },
			};
		}
	}
	throw new TypeError("Invalid SSH environment reply");
}
