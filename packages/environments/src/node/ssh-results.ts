import { isRecord } from "@tome/kit/json";
import {
	err,
	ok,
	FileError,
	ExecutionError,
	type ExecutionEnv,
	type BinaryReader,
	type DirReader,
	type FileSearch,
	type TextLineReader,
	type FileErrorCode,
	type FileInfo,
	type FileListEntry,
	type FileWatcher,
	type FileSearchMatch,
	type Result,
	type ShellExecResult,
	type ExecutionErrorCode,
} from "../execution-env.ts";

type Operations = ExecutionEnv & BinaryReader & DirReader & FileSearch & TextLineReader;
export type SshMethod = Exclude<keyof Operations, "id" | "cwd"> | "stop" | "backup" | "terminal";
export type FileMethod = Exclude<SshMethod, "terminal" | "backup" | "stop" | "close" | "cleanup" | "exec">;
export type OpenMethod = Extract<FileMethod, `open${string}`>;
type FileValues = {
	[M in FileMethod]: M extends OpenMethod
		? { handle: number }
		: M extends "watch"
			? { handle: number; mode: FileWatcher["mode"] }
			: Extract<Awaited<ReturnType<NonNullable<Operations[M]>>>, { ok: true }>["value"];
};

function isEntry(value: unknown): value is FileListEntry {
	return (
		isRecord(value) &&
		typeof value.path === "string" &&
		(value.kind === "file" || value.kind === "directory" || value.kind === "symlink")
	);
}

export function isCount(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isInfo(value: unknown): value is FileInfo {
	return (
		isRecord(value) &&
		isEntry(value) &&
		typeof value.name === "string" &&
		isCount(value.size) &&
		Number.isFinite(value.mtimeMs) &&
		(value.replaceRevision === undefined ||
			(typeof value.replaceRevision === "string" && /^[0-9a-f]{64}$/.test(value.replaceRevision)))
	);
}

function isMatch(value: unknown): value is FileSearchMatch {
	if (!isRecord(value) || typeof value.path !== "string" || typeof value.dir !== "boolean") return false;
	const { path, marks } = value;
	return marks === undefined || (Array.isArray(marks) && marks.every((n: unknown) => isCount(n) && n < path.length));
}

function isOpened(value: unknown, id: number): value is { handle: number } {
	return isRecord(value) && value.handle === id;
}

const isString = (value: unknown) => typeof value === "string";
const isEmpty = (value: unknown) => value === undefined;
const isBytes = (value: unknown) => value instanceof Uint8Array;

// Each operation decodes its own success value. A new environment method needs a wire check here.
const fileValues: { [K in FileMethod]: (value: unknown, id: number) => value is FileValues[K] } = {
	absolutePath: isString,
	joinPath: isString,
	pathCaseSensitive: (value) => typeof value === "boolean",
	readTextFile: isString,
	canonicalPath: isString,
	createTempFile: isString,
	createTempDir: isString,
	exists: (value) => typeof value === "boolean",
	readTextLines: (value): value is string[] => Array.isArray(value) && value.every(isString),
	readBinaryFile: isBytes,
	read: isBytes,
	createFile: (value) => typeof value === "boolean",
	replaceFile: (value) => typeof value === "boolean",
	writeFile: isEmpty,
	appendFile: isEmpty,
	truncateFile: isEmpty,
	flushFile: isEmpty,
	flushDir: isEmpty,
	renameFile: isEmpty,
	createDir: isEmpty,
	remove: isEmpty,
	fileInfo: isInfo,
	info: isInfo,
	listDir: (value): value is FileInfo[] => Array.isArray(value) && value.every(isInfo),
	listFiles: (value): value is FileValues["listFiles"] =>
		isRecord(value) &&
		Array.isArray(value.entries) &&
		value.entries.every(isEntry) &&
		typeof value.truncated === "boolean",
	openTextLineReader: isOpened,
	openBinaryReader: isOpened,
	openFileSearch: isOpened,
	openDirReader: isOpened,
	watch: (value, id): value is FileValues["watch"] =>
		isRecord(value) && value.handle === id && (value.mode === "native" || value.mode === "polling"),
	readLine: (value): value is FileValues["readLine"] =>
		value === undefined ||
		(isRecord(value) && typeof value.text === "string" && typeof value.terminated === "boolean"),
	next: (value): value is FileValues["next"] =>
		isRecord(value) && Array.isArray(value.entries) && value.entries.every(isInfo) && typeof value.done === "boolean",
	scanLines: (value): value is FileValues["scanLines"] =>
		isRecord(value) &&
		[
			value.newlines,
			value.start,
			value.end,
			value.firstLineEnd,
			value.lastLineStart,
			value.selectedBytes,
			value.firstLineBytes,
		].every(isCount),
	query: (value): value is FileValues["query"] =>
		isRecord(value) &&
		Array.isArray(value.matches) &&
		value.matches.every(isMatch) &&
		isCount(value.scanned) &&
		typeof value.complete === "boolean" &&
		typeof value.truncated === "boolean",
};

export function isSshMethod(op: unknown): op is SshMethod {
	return (
		typeof op === "string" &&
		(Object.hasOwn(fileValues, op) ||
			op === "exec" ||
			op === "cleanup" ||
			op === "close" ||
			op === "stop" ||
			op === "terminal" ||
			op === "backup")
	);
}

export function readFileResult<M extends FileMethod>(
	op: M,
	reply: unknown,
	id: number,
): Result<FileValues[M], FileError> {
	if (isRecord(reply)) {
		const { ok: success, value, error } = reply;
		if (success === true && fileValues[op](value, id)) return ok(value);
		if (success === false && isRecord(error) && typeof error.message === "string")
			return err(
				new FileError(fileCode(error.code), error.message, typeof error.path === "string" ? error.path : undefined),
			);
	}
	throw new TypeError(`Invalid remote result for ${op}`);
}

function executionCode(value: unknown): ExecutionErrorCode {
	switch (value) {
		case "timeout":
		case "aborted":
		case "callback_error":
		case "spawn_error":
		case "shell_unavailable":
			return value;
		default:
			return "unknown";
	}
}

export function readCommandResult(reply: unknown): Result<ShellExecResult, ExecutionError> {
	if (isRecord(reply)) {
		const { ok: success, value, error } = reply;
		if (
			success === true &&
			isRecord(value) &&
			typeof value.exitCode === "number" &&
			Number.isSafeInteger(value.exitCode) &&
			(value.outputDetached === undefined || value.outputDetached === true) &&
			(value.spillPath === undefined || typeof value.spillPath === "string")
		) {
			return ok({
				exitCode: value.exitCode,
				...(value.outputDetached && { outputDetached: true }),
				...(value.spillPath !== undefined ? { spillPath: value.spillPath } : {}),
			});
		}
		if (success === false && isRecord(error) && typeof error.message === "string") {
			const failure = new ExecutionError(executionCode(error.code), error.message);
			if (typeof error.spillPath === "string") failure.spillPath = error.spillPath;
			return err(failure);
		}
	}
	throw new TypeError("Invalid remote command result");
}

export function fileCode(value: unknown): FileErrorCode {
	switch (value) {
		case "aborted":
		case "not_found":
		case "permission_denied":
		case "not_directory":
		case "is_directory":
		case "invalid":
		case "not_supported":
			return value;
		default:
			return "unknown";
	}
}
