import { constants, type Dir, type Stats } from "node:fs";
import { randomUUID } from "node:crypto";
import { lstat, link, mkdir, open, opendir, rm, type FileHandle } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { Context } from "@tome/kit/context";
import { StreamDecoder } from "../text-decoder.ts";
import {
	err,
	FileError,
	ok,
	toError,
	type BinaryReader,
	type DirReader,
	type FileInfo,
	type FileKind,
	type LineScan,
	type Result,
	type TextLine,
	type TextLineReader,
} from "../execution-env.ts";
import { replaceRevision } from "./conditional-file.ts";
import { LineScanner } from "../line-scanner.ts";

export function reportCloseFailure() {
	process.emitWarning("Could not close the workspace file handle after a file operation.");
}

export function fileError(value: unknown, path: string | undefined): FileError {
	if (value instanceof FileError) return value;
	const cause = toError(value);
	const errorPath =
		"code" in cause && typeof Reflect.get(cause, "path") === "string" ? Reflect.get(cause, "path") : path;
	const code = "code" in cause ? cause.code : undefined;
	const mapped =
		code === "ABORT_ERR"
			? "aborted"
			: code === "ENOENT"
				? "not_found"
				: code === "EACCES" || code === "EPERM"
					? "permission_denied"
					: code === "ENOTDIR"
						? "not_directory"
						: code === "EISDIR"
							? "is_directory"
							: code === "EINVAL" || code === "ENXIO"
								? "invalid"
								: "unknown";
	return new FileError(mapped, cause.message, errorPath, cause);
}

export function checkFileContext(context: Context, path: string | undefined): void {
	if (context.abortSignal?.aborted) throw new FileError("aborted", "aborted", path);
}

export async function fileOperation<T>(
	path: string | undefined,
	context: Context,
	run: () => Promise<T>,
): Promise<Result<T, FileError>> {
	try {
		checkFileContext(context, path);
		return ok(await run());
	} catch (error) {
		return err(fileError(error, path));
	}
}

export async function publishFile(path: string, data: string | Uint8Array, signal?: AbortSignal) {
	signal?.throwIfAborted();
	const temp = join(dirname(path), `.upload-${randomUUID()}`);
	const handle = await open(temp, "wx", 0o600);
	try {
		try {
			await handle.writeFile(data, signal ? { signal } : {});
			await handle.sync();
		} finally {
			await handle.close();
		}
		signal?.throwIfAborted();
		try {
			await link(temp, path);
		} catch (error) {
			if (error instanceof Error && "code" in error && error.code === "EEXIST") return false;
			throw error;
		}
		return true;
	} finally {
		await rm(temp, { force: true });
	}
}

export function describeFile(path: string, stat: Stats): FileInfo | undefined {
	const kind: FileKind | undefined = stat.isSymbolicLink()
		? "symlink"
		: stat.isFile()
			? "file"
			: stat.isDirectory()
				? "directory"
				: undefined;
	return kind === undefined ? undefined : { name: basename(path), path, kind, size: stat.size, mtimeMs: stat.mtimeMs };
}

function requireOpen(closed: boolean, path: string, reader: string): void {
	if (closed) throw new FileError("invalid", `${reader} is closed`, path);
}

function natural(value: number): boolean {
	return Number.isSafeInteger(value) && value >= 0;
}

class ReaderQueue {
	#pending: Promise<void> = Promise.resolve();
	#closing: Promise<void> | undefined;
	readonly #path: string;
	readonly #name: string;

	constructor(path: string, name: string) {
		this.#path = path;
		this.#name = name;
	}

	read<T>(context: Context, read: () => Promise<T>): Promise<Result<T, FileError>> {
		if (this.#closing) {
			return fileOperation(this.#path, context, async () => {
				throw new FileError("invalid", `${this.#name} is closed`, this.#path);
			});
		}
		const result = this.#pending.then(() => fileOperation(this.#path, context, read));
		this.#pending = result.then(() => undefined);
		return result;
	}

	close(release: () => Promise<void>): Promise<void> {
		this.#closing ??= this.#pending.then(release).catch(reportCloseFailure);
		return this.#closing;
	}
}

class FileLines implements TextLineReader {
	readonly #handle: FileHandle;
	readonly #path: string;
	readonly #decoder = new StreamDecoder();
	readonly #buffer = new Uint8Array(65536);
	#offset = 0;
	#text = "";
	#ended = false;
	readonly #queue: ReaderQueue;
	constructor(handle: FileHandle, path: string) {
		this.#handle = handle;
		this.#path = path;
		this.#queue = new ReaderQueue(path, "Text line reader");
	}
	readLine(context: Context): Promise<Result<TextLine | undefined, FileError>> {
		return this.#queue.read(context, async () => {
			let newline = this.#text.indexOf("\n");
			while (newline < 0 && !this.#ended) {
				const buffer = this.#buffer;
				const { bytesRead } = await this.#handle.read(buffer, 0, buffer.length, this.#offset);
				// Keep the position unchanged on cancellation so a retry reads these bytes again.
				checkFileContext(context, this.#path);
				this.#offset += bytesRead;
				this.#ended = bytesRead === 0;
				const text = this.#ended ? this.#decoder.decode() : this.#decoder.decode(buffer.subarray(0, bytesRead));
				const found = text.indexOf("\n");
				if (found >= 0) newline = this.#text.length + found;
				this.#text += text;
			}
			if (newline >= 0) {
				const text = this.#text.slice(0, newline);
				this.#text = this.#text.slice(newline + 1);
				return { text, terminated: true };
			}
			if (!this.#text.length) return undefined;
			const text = this.#text;
			this.#text = "";
			return { text, terminated: false };
		});
	}
	close(_context: Context): Promise<void> {
		return this.#queue.close(() => {
			this.#text = "";
			return this.#handle.close();
		});
	}
}

class FileBytes implements BinaryReader {
	readonly #handle: FileHandle;
	readonly #path: string;
	#closed = false;
	readonly #noFollow: boolean;
	constructor(handle: FileHandle, path: string, noFollow: boolean) {
		this.#noFollow = noFollow;
		this.#handle = handle;
		this.#path = path;
	}
	info(context: Context): Promise<Result<FileInfo, FileError>> {
		return fileOperation(this.#path, context, async () => {
			requireOpen(this.#closed, this.#path, "Binary reader");
			const stat = await this.#handle.stat();
			const info = describeFile(this.#path, stat);
			checkFileContext(context, this.#path);
			if (info === undefined) throw new FileError("invalid", "Not a regular file", this.#path);
			const revision = this.#noFollow && replaceRevision(stat);
			if (revision) info.replaceRevision = revision;
			return info;
		});
	}
	read(offset: number, length: number, context: Context): Promise<Result<Uint8Array, FileError>> {
		return fileOperation(this.#path, context, async () => {
			requireOpen(this.#closed, this.#path, "Binary reader");
			if (!natural(offset) || !natural(length))
				throw new FileError("invalid", "Offset and length must be non-negative safe integers", this.#path);
			const chunks: Uint8Array[] = [];
			let total = 0;
			while (total < length) {
				const buffer = new Uint8Array(Math.min(length - total, 1024 * 1024));
				const { bytesRead } = await this.#handle.read(buffer, 0, buffer.length, offset + total);
				checkFileContext(context, this.#path);
				if (bytesRead === 0) break;
				chunks.push(buffer.subarray(0, bytesRead));
				total += bytesRead;
			}
			if (chunks.length === 1 && chunks[0]) return chunks[0];
			const bytes = new Uint8Array(total);
			let position = 0;
			for (const chunk of chunks) {
				bytes.set(chunk, position);
				position += chunk.length;
			}
			return bytes;
		});
	}
	scanLines(options: { startLine: number; endLine?: number }, context: Context): Promise<Result<LineScan, FileError>> {
		return fileOperation(this.#path, context, async () => {
			requireOpen(this.#closed, this.#path, "Binary reader");
			if (
				!natural(options.startLine) ||
				(options.endLine !== undefined &&
					options.endLine !== Infinity &&
					(!natural(options.endLine) || options.endLine <= options.startLine))
			)
				throw new FileError("invalid", "Invalid line range", this.#path);
			const scanner = new LineScanner(options.startLine, options.endLine);
			const buffer = Buffer.allocUnsafe(65536);
			for (let offset = 0; ; ) {
				const { bytesRead } = await this.#handle.read(buffer, 0, buffer.length, offset);
				checkFileContext(context, this.#path);
				if (!bytesRead) return scanner.finish();
				scanner.push(buffer.subarray(0, bytesRead));
				offset += bytesRead;
			}
		});
	}
	async close(_context: Context): Promise<void> {
		if (this.#closed) return;
		this.#closed = true;
		await this.#handle.close().catch(reportCloseFailure);
	}
}

class DirectoryPages implements DirReader {
	readonly #dir: Dir;
	readonly #path: string;
	readonly #queue: ReaderQueue;
	#ended = false;
	#bufferedEntries: FileInfo[] = [];
	#pendingName: string | undefined;
	constructor(dir: Dir, path: string) {
		this.#dir = dir;
		this.#path = path;
		this.#queue = new ReaderQueue(path, "Directory reader");
	}
	next(maxEntries: number, context: Context): Promise<Result<{ entries: FileInfo[]; done: boolean }, FileError>> {
		return this.#queue.read(context, async () => {
			if (!natural(maxEntries) || maxEntries === 0)
				throw new FileError("invalid", "maxEntries must be a positive safe integer", this.#path);
			const entries = this.#bufferedEntries.splice(0, maxEntries);
			try {
				while (!this.#ended && entries.length < maxEntries) {
					checkFileContext(context, this.#path);
					this.#pendingName ??= (await this.#dir.read())?.name;
					if (this.#pendingName === undefined) {
						this.#ended = true;
						break;
					}
					checkFileContext(context, this.#path);
					const path = join(this.#path, this.#pendingName);
					try {
						const info = describeFile(path, await lstat(path));
						if (info) entries.push(info);
					} catch (error) {
						const failure = fileError(error, path);
						if (failure.code !== "not_found") throw failure;
					}
					this.#pendingName = undefined;
				}
				if (entries.length) checkFileContext(context, this.#path);
				return { entries, done: this.#ended && this.#bufferedEntries.length === 0 };
			} catch (error) {
				// A failed page has no consumer. Retry its inspected entries before the pending name.
				this.#bufferedEntries = entries.concat(this.#bufferedEntries);
				throw error;
			}
		});
	}
	close(_context: Context): Promise<void> {
		return this.#queue.close(() => {
			this.#bufferedEntries = [];
			this.#pendingName = undefined;
			return this.#dir.close();
		});
	}
}

async function openFile(path: string, flags: number, mode?: "noFollow" | "lines"): Promise<FileHandle> {
	const noFollow = mode === "noFollow";
	if (noFollow && process.platform === "win32" && (await lstat(path)).isSymbolicLink())
		throw new FileError("invalid", "Refusing to follow a symbolic link", path);
	if (process.platform !== "win32") flags |= constants.O_NONBLOCK | (noFollow ? constants.O_NOFOLLOW : 0);
	const handle = await open(path, flags);
	try {
		const info = await handle.stat();
		if (info.isDirectory() && mode === "lines") return handle;
		if (info.isDirectory())
			throw new FileError("is_directory", "EISDIR: illegal operation on a directory, read", path);
		if (!info.isFile()) throw new FileError("invalid", "Not a regular file", path);
		return handle;
	} catch (error) {
		await handle.close().catch(reportCloseFailure);
		throw error;
	}
}

export function withFile<T>(
	path: string,
	context: Context,
	flags: number,
	run: (handle: FileHandle) => Promise<T>,
): Promise<Result<T, FileError>> {
	return fileOperation(path, context, async () => {
		let handle: FileHandle;
		let creating = false;
		try {
			handle = await openFile(path, flags & ~constants.O_CREAT);
		} catch (error) {
			if (!(flags & constants.O_CREAT) || !(error instanceof Error && "code" in error && error.code === "ENOENT"))
				throw error;
			checkFileContext(context, path);
			await mkdir(dirname(path), { recursive: true });
			checkFileContext(context, path);
			// Creating the file is already a mutation. Finish its first write even if cancellation follows.
			creating = true;
			handle = await openFile(path, flags);
		}
		try {
			if (!creating) checkFileContext(context, path);
			const result = await run(handle);
			// Once a write starts, report its actual outcome so retries cannot duplicate an append.
			if (!(flags & constants.O_WRONLY)) checkFileContext(context, path);
			return result;
		} finally {
			await handle.close().catch(reportCloseFailure);
		}
	});
}

export async function openLines(path: string, context: Context): Promise<Result<TextLineReader, FileError>> {
	return fileOperation(path, context, async () => {
		const handle = await openFile(path, constants.O_RDONLY, "lines");
		await checkAcquisition(handle, context, path);
		return new FileLines(handle, path);
	});
}
export async function openBytes(
	path: string,
	noFollow: boolean,
	context: Context,
): Promise<Result<BinaryReader, FileError>> {
	return fileOperation(path, context, async () => {
		try {
			const handle = await openFile(path, constants.O_RDONLY, noFollow ? "noFollow" : undefined);
			await checkAcquisition(handle, context, path);
			return new FileBytes(handle, path, noFollow);
		} catch (error) {
			if (
				noFollow &&
				error instanceof Error &&
				"code" in error &&
				(error.code === "ELOOP" || error.code === "EMLINK")
			)
				throw new FileError("invalid", "Refusing to follow a symbolic link", path, error);
			throw error;
		}
	});
}
export async function openDirectory(path: string, context: Context): Promise<Result<DirReader, FileError>> {
	return fileOperation(path, context, async () => {
		const dir = await opendir(path);
		await checkAcquisition(dir, context, path);
		return new DirectoryPages(dir, path);
	});
}

async function checkAcquisition(resource: { close(): Promise<void> }, context: Context, path: string): Promise<void> {
	if (!context.abortSignal?.aborted) return;
	await resource.close().catch(reportCloseFailure);
	checkFileContext(context, path);
}
