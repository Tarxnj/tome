import type { Context } from "@tome/kit/context";
import type { Result } from "./result.ts";

export type FileKind = "file" | "directory" | "symlink";
export type FileErrorCode =
	| "aborted"
	| "not_found"
	| "permission_denied"
	| "not_directory"
	| "is_directory"
	| "invalid"
	| "not_supported"
	| "unknown";
export class FileError extends Error {
	public code: FileErrorCode;
	public path?: string;
	constructor(code: FileErrorCode, message: string, path?: string, cause?: Error) {
		super(message, cause === undefined ? undefined : { cause });
		this.name = "FileError";
		this.code = code;
		if (path !== undefined) this.path = path;
	}
}
export interface FileInfo {
	name: string;
	path: string;
	kind: FileKind;
	size: number;
	mtimeMs: number;
	/** A no-follow binary reader can offer an opaque revision for conditional replacement. */
	replaceRevision?: string;
}
export interface TextLine {
	text: string;
	terminated: boolean;
}
export interface TextLineReader {
	readLine(context: Context): Promise<Result<TextLine | undefined, FileError>>;
	close(context: Context): Promise<void>;
}
export interface LineScan {
	newlines: number;
	start: number;
	end: number;
	firstLineEnd: number;
	lastLineStart: number;
	selectedBytes: number;
	firstLineBytes: number;
}
export interface BinaryReader {
	info(context: Context): Promise<Result<FileInfo, FileError>>;
	read(offset: number, length: number, context: Context): Promise<Result<Uint8Array, FileError>>;
	scanLines(options: { startLine: number; endLine?: number }, context: Context): Promise<Result<LineScan, FileError>>;
	close(context: Context): Promise<void>;
}
export interface DirReader {
	next(maxEntries: number, context: Context): Promise<Result<{ entries: FileInfo[]; done: boolean }, FileError>>;
	close(context: Context): Promise<void>;
}
export interface WatchTarget {
	path: string;
	recursive?: boolean;
	exclude?: { hidden?: boolean; names?: readonly string[] };
}
export type FileChange =
	| { readonly kind: "paths"; readonly paths: string[] }
	| { readonly kind: "overflow" }
	| { readonly kind: "failed"; readonly error: FileError };
export interface FileWatcher {
	readonly mode: "native" | "polling";
	stop(context: Context): Promise<void>;
}
export interface ListFilesOptions {
	hidden?: boolean;
	gitignore?: boolean;
	exclude?: readonly string[];
	maxEntries?: number;
	maxBytes?: number;
	timeoutMs?: number;
}
export interface FileListEntry {
	path: string;
	kind: FileKind;
}
export interface FileListing {
	entries: FileListEntry[];
	truncated: boolean;
}
export interface FileSearchOptions {
	readonly gitignore?: boolean;
	readonly exclude?: readonly string[];
	readonly defer?: readonly string[];
	readonly maxEntries?: number;
}

export interface FileSearchMatch {
	readonly path: string;
	readonly dir: boolean;
	readonly marks?: readonly number[];
}

export interface FileSearchResult {
	readonly matches: readonly FileSearchMatch[];
	readonly scanned: number;
	readonly complete: boolean;
	readonly truncated: boolean;
}

export interface FileSearch {
	query(
		text: string,
		options: { readonly limit?: number } | undefined,
		context: Context,
	): Promise<Result<FileSearchResult, FileError>>;
	close(context: Context): Promise<void>;
}

export interface FileSystem {
	readonly id: string;
	cwd: string;
	absolutePath(path: string, context: Context): Promise<Result<string, FileError>>;
	joinPath(parts: string[], context: Context): Promise<Result<string, FileError>>;
	/** Case rules for identity comparisons, including paths that do not exist yet. Omission means case-sensitive. */
	pathCaseSensitive?(path: string, context: Context): Promise<Result<boolean, FileError>>;
	readTextFile(path: string, context: Context): Promise<Result<string, FileError>>;
	openTextLineReader(path: string, context: Context): Promise<Result<TextLineReader, FileError>>;
	readTextLines(
		path: string,
		options: { maxLines?: number } | undefined,
		context: Context,
	): Promise<Result<string[], FileError>>;
	readBinaryFile(path: string, context: Context): Promise<Result<Uint8Array, FileError>>;
	openBinaryReader(
		path: string,
		options: { noFollow?: boolean } | undefined,
		context: Context,
	): Promise<Result<BinaryReader, FileError>>;
	/** Publish the complete contents only if the path does not exist. Return false on collision. */
	createFile?(path: string, content: string | Uint8Array, context: Context): Promise<Result<boolean, FileError>>;
	/** Replace a regular file under cwd only if its revision and complete SHA-256 digest still match. Return false on conflict. */
	replaceFile?(
		path: string,
		expected: { revision: string; sha256: string },
		content: string | Uint8Array,
		context: Context,
	): Promise<Result<boolean, FileError>>;
	writeFile(path: string, content: string | Uint8Array, context: Context): Promise<Result<void, FileError>>;
	appendFile(path: string, content: string | Uint8Array, context: Context): Promise<Result<void, FileError>>;
	truncateFile(path: string, size: number, context: Context): Promise<Result<void, FileError>>;
	flushFile(path: string, context: Context): Promise<Result<void, FileError>>;
	/** Persist directory entries after creating, renaming or removing files. */
	flushDir(path: string, context: Context): Promise<Result<void, FileError>>;
	renameFile(sourcePath: string, destinationPath: string, context: Context): Promise<Result<void, FileError>>;
	fileInfo(path: string, context: Context): Promise<Result<FileInfo, FileError>>;
	listDir(path: string, context: Context): Promise<Result<FileInfo[], FileError>>;
	openFileSearch?(
		path: string,
		options: FileSearchOptions | undefined,
		context: Context,
	): Promise<Result<FileSearch, FileError>>;
	listFiles?(
		path: string,
		options: ListFilesOptions | undefined,
		context: Context,
	): Promise<Result<FileListing, FileError>>;
	openDirReader(path: string, context: Context): Promise<Result<DirReader, FileError>>;
	watch(
		targets: readonly WatchTarget[],
		onChange: (change: FileChange) => void,
		context: Context,
	): Promise<Result<FileWatcher, FileError>>;
	canonicalPath(path: string, context: Context): Promise<Result<string, FileError>>;
	exists(path: string, context: Context): Promise<Result<boolean, FileError>>;
	createDir(
		path: string,
		options: { recursive?: boolean } | undefined,
		context: Context,
	): Promise<Result<void, FileError>>;
	remove(
		path: string,
		options: { recursive?: boolean; force?: boolean } | undefined,
		context: Context,
	): Promise<Result<void, FileError>>;
	createTempDir(prefix: string | undefined, context: Context): Promise<Result<string, FileError>>;
	createTempFile(
		options: { prefix?: string; suffix?: string } | undefined,
		context: Context,
	): Promise<Result<string, FileError>>;
	cleanup(context?: Context): Promise<void>;
}
