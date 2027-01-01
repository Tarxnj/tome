import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, mkdtemp, open, readdir, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Context } from "@tome/kit/context";
import {
	type BinaryReader,
	type DirReader,
	type ExecutionEnv,
	type ExecutionError,
	err,
	FileError,
	type FileInfo,
	type FileListing,
	type ListFilesOptions,
	type FileWatcher,
	ok,
	type Result,
	type ShellExecOptions,
	type ShellExecResult,
	type TextLineReader,
	type FileChange,
	type WatchTarget,
	type FileSearch,
	type FileSearchOptions,
} from "../execution-env.ts";
import {
	reportCloseFailure,
	publishFile,
	checkFileContext,
	describeFile,
	fileOperation,
	openBytes,
	openDirectory,
	openLines,
	withFile,
} from "./file-operations.ts";
import { replaceContents } from "./conditional-file.ts";
import { FileIgnoreRules } from "../file-ignore.ts";
import { listNodeFiles } from "./file-listing.ts";
import { openNodeFileSearch } from "./file-search.ts";
import { terminate } from "./process-tree.ts";
import { runCommand } from "./run-command.ts";
import { NodeFileWatcher, type NodeWatchOptions } from "./file-watcher.ts";

export type { NodeWatchOptions } from "./file-watcher.ts";

async function removeTempDirectory(path: string) {
	await rm(path, { recursive: true, force: true }).catch(() =>
		process.emitWarning("Could not remove a temporary workspace directory."),
	);
}

export class NodeExecutionEnv implements ExecutionEnv {
	readonly id: string = "node:local";
	cwd: string;
	private readonly caseSensitivePaths: boolean;
	private readonly ignoreRules: FileIgnoreRules;
	private readonly shellPath: string | undefined;
	private readonly shellEnv: NodeJS.ProcessEnv | undefined;
	private readonly watchOptions: NodeWatchOptions;
	private readonly processes = new Set<ChildProcess>();
	private readonly ownedTempDirs = new Set<string>();
	private cleanupEpoch = 0;
	constructor(options: {
		cwd: string;
		caseSensitivePaths?: boolean;
		shellPath?: string;
		shellEnv?: Record<string, string | undefined>;
		watch?: NodeWatchOptions;
	}) {
		this.cwd = options.cwd;
		this.caseSensitivePaths =
			options.caseSensitivePaths ?? (process.platform !== "win32" && process.platform !== "darwin");
		this.ignoreRules = new FileIgnoreRules({ caseSensitive: this.caseSensitivePaths });
		this.shellPath = options.shellPath;
		this.shellEnv = options.shellEnv;
		this.watchOptions = options.watch ?? {};
	}
	private resolvePath(path: string): string {
		if (path.startsWith("file://")) {
			try {
				return normalize(fileURLToPath(path));
			} catch {
				return resolve(this.cwd, path);
			}
		}
		if (path === "~") path = homedir();
		else if (path.startsWith("~/") || (process.platform === "win32" && path.startsWith("~\\")))
			path = join(homedir(), path.slice(2));
		return normalize(resolve(this.cwd, path));
	}
	absolutePath(path: string, _context: Context): Promise<Result<string, FileError>> {
		return Promise.resolve(ok(this.resolvePath(path)));
	}
	joinPath(parts: string[], _context: Context): Promise<Result<string, FileError>> {
		return Promise.resolve(ok(join(...parts)));
	}
	pathCaseSensitive(_path: string, _context: Context): Promise<Result<boolean, FileError>> {
		return Promise.resolve(ok(this.caseSensitivePaths));
	}
	readTextFile(path: string, context: Context): Promise<Result<string, FileError>> {
		return withFile(this.resolvePath(path), context, constants.O_RDONLY, (file) =>
			file.readFile({ encoding: "utf8", signal: context.abortSignal }),
		);
	}
	readBinaryFile(path: string, context: Context): Promise<Result<Uint8Array, FileError>> {
		return withFile(this.resolvePath(path), context, constants.O_RDONLY, (file) =>
			file.readFile({ signal: context.abortSignal }),
		);
	}
	openTextLineReader(path: string, context: Context): Promise<Result<TextLineReader, FileError>> {
		return openLines(this.resolvePath(path), context);
	}
	async readTextLines(
		path: string,
		options: { maxLines?: number } | undefined,
		context: Context,
	): Promise<Result<string[], FileError>> {
		if (options?.maxLines !== undefined && Number.isNaN(options.maxLines))
			return err(new FileError("invalid", "maxLines must be a number", this.resolvePath(path)));
		if (options?.maxLines !== undefined && options.maxLines <= 0) return ok([]);
		const result = await this.openTextLineReader(path, context);
		if (!result.ok) return result;
		const reader = result.value;
		const lines: string[] = [];
		try {
			while (options?.maxLines === undefined || lines.length < options.maxLines) {
				const line = await reader.readLine(context);
				if (!line.ok) return line;
				if (line.value === undefined) break;
				lines.push(line.value.text);
			}
			return ok(lines);
		} finally {
			await reader.close(context);
		}
	}
	openBinaryReader(
		path: string,
		options: { noFollow?: boolean } | undefined,
		context: Context,
	): Promise<Result<BinaryReader, FileError>> {
		return openBytes(this.resolvePath(path), options?.noFollow === true, context);
	}
	createFile(path: string, content: string | Uint8Array, context: Context) {
		const target = this.resolvePath(path);
		return fileOperation(target, context, async () => {
			await mkdir(dirname(target), { recursive: true });
			return publishFile(target, content, context.abortSignal);
		});
	}
	replaceFile(
		path: string,
		expected: { revision: string; sha256: string },
		content: string | Uint8Array,
		context: Context,
	) {
		const target = this.resolvePath(path);
		const cwd = this.cwd;
		return fileOperation(target, context, () => replaceContents(cwd, target, expected, content, context));
	}
	writeFile(path: string, content: string | Uint8Array, context: Context): Promise<Result<void, FileError>> {
		return withFile(this.resolvePath(path), context, constants.O_WRONLY | constants.O_CREAT, async (file) => {
			// Opening the file must not destroy its contents before the cancellation check.
			await file.writeFile(content);
			await file.truncate(Buffer.byteLength(content));
		});
	}
	appendFile(path: string, content: string | Uint8Array, context: Context): Promise<Result<void, FileError>> {
		const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND;
		return withFile(this.resolvePath(path), context, flags, (file) => file.writeFile(content));
	}
	truncateFile(path: string, size: number, context: Context): Promise<Result<void, FileError>> {
		const target = this.resolvePath(path);
		return fileOperation(target, context, async () => {
			if (!Number.isSafeInteger(size) || size < 0)
				throw new FileError("invalid", "File size must be a non-negative safe integer", target);
			const handle = await open(target, "r+");
			try {
				checkFileContext(context, target);
				await handle.truncate(size);
			} finally {
				await handle.close().catch(reportCloseFailure);
			}
		});
	}
	flushFile(path: string, context: Context): Promise<Result<void, FileError>> {
		const flags = process.platform === "win32" ? constants.O_RDWR : constants.O_RDONLY;
		return withFile(this.resolvePath(path), context, flags, (file) => file.sync());
	}
	flushDir(path: string, context: Context): Promise<Result<void, FileError>> {
		const target = this.resolvePath(path);
		return fileOperation(target, context, async () => {
			if (process.platform === "win32" && !(await stat(target)).isDirectory())
				throw new FileError("not_directory", "Not a directory", target);
			// O_DIRECTORY rejects files and FIFOs without waiting for a writer.
			const handle = await open(
				target,
				process.platform === "win32" ? "r+" : constants.O_RDONLY | constants.O_DIRECTORY,
			);
			try {
				if (process.platform === "win32" && !(await handle.stat()).isDirectory())
					throw new FileError("not_directory", "Not a directory", target);
				await handle.sync();
				checkFileContext(context, target);
			} finally {
				await handle.close().catch(reportCloseFailure);
			}
		});
	}
	renameFile(sourcePath: string, destinationPath: string, context: Context): Promise<Result<void, FileError>> {
		const source = this.resolvePath(sourcePath),
			destination = this.resolvePath(destinationPath);
		if (context.abortSignal?.aborted) return Promise.resolve(err(new FileError("aborted", "aborted", destination)));
		return fileOperation(source, context, () => rename(source, destination));
	}
	fileInfo(path: string, context: Context): Promise<Result<FileInfo, FileError>> {
		const target = this.resolvePath(path);
		return fileOperation(target, context, async () => {
			const info = describeFile(target, await lstat(target));
			if (!info) throw new FileError("invalid", "Unsupported file type", target);
			return info;
		});
	}
	openFileSearch(
		path: string,
		options: FileSearchOptions | undefined,
		context: Context,
	): Promise<Result<FileSearch, FileError>> {
		const target = this.resolvePath(path);
		return fileOperation(target, context, () => openNodeFileSearch(target, options ?? {}, context, this.ignoreRules));
	}
	listFiles(
		path: string,
		options: ListFilesOptions | undefined,
		context: Context,
	): Promise<Result<FileListing, FileError>> {
		const root = this.resolvePath(path);
		return fileOperation(root, context, () => listNodeFiles(root, options ?? {}, context, this.ignoreRules));
	}
	listDir(path: string, context: Context): Promise<Result<FileInfo[], FileError>> {
		const target = this.resolvePath(path);
		return fileOperation(target, context, async () => {
			const files: FileInfo[] = [];
			for (const name of await readdir(target)) {
				checkFileContext(context, target);
				try {
					const path = join(target, name);
					const info = describeFile(path, await lstat(path));
					if (info) files.push(info);
				} catch (error) {
					if (error instanceof Error && "code" in error && error.code === "ENOENT") continue;
					throw error;
				}
			}
			checkFileContext(context, target);
			return files;
		});
	}
	openDirReader(path: string, context: Context): Promise<Result<DirReader, FileError>> {
		return openDirectory(this.resolvePath(path), context);
	}
	watch(
		targets: readonly WatchTarget[],
		onChange: (change: FileChange) => void,
		context: Context,
	): Promise<Result<FileWatcher, FileError>> {
		return fileOperation(undefined, context, async () => {
			const watcher = await NodeFileWatcher.open(
				targets,
				(path) => this.resolvePath(path),
				onChange,
				this.watchOptions,
			);
			if (context.abortSignal?.aborted) {
				await watcher.stop(context);
				checkFileContext(context, undefined);
			}
			return watcher;
		});
	}
	canonicalPath(path: string, context: Context): Promise<Result<string, FileError>> {
		const target = this.resolvePath(path);
		return fileOperation(target, context, () => realpath(target));
	}
	async exists(path: string, context: Context): Promise<Result<boolean, FileError>> {
		const result = await this.fileInfo(path, context);
		if (result.ok) return ok(true);
		return result.error.code === "not_found" ? ok(false) : result;
	}
	createDir(
		path: string,
		options: { recursive?: boolean } | undefined,
		context: Context,
	): Promise<Result<void, FileError>> {
		const target = this.resolvePath(path);
		return fileOperation(target, context, async () => {
			await mkdir(target, { recursive: options?.recursive ?? true });
		});
	}
	remove(
		path: string,
		options: { recursive?: boolean; force?: boolean } | undefined,
		context: Context,
	): Promise<Result<void, FileError>> {
		const target = this.resolvePath(path);
		return fileOperation(target, context, () =>
			rm(target, { recursive: options?.recursive ?? false, force: options?.force ?? false }),
		);
	}
	createTempDir(prefix: string | undefined, context: Context): Promise<Result<string, FileError>> {
		return fileOperation(undefined, context, () => {
			const name = prefix ?? "tmp-";
			if (
				name.length === 0 ||
				name.includes("/") ||
				name.includes("\\") ||
				name.includes("\0") ||
				name === "." ||
				name === ".."
			) {
				throw new FileError(
					"invalid",
					"Temp directory prefix must not be empty or contain path separators or traversal segments",
				);
			}
			return mkdtemp(join(tmpdir(), name));
		});
	}
	async createTempFile(
		options: { prefix?: string; suffix?: string } | undefined,
		context: Context,
	): Promise<Result<string, FileError>> {
		const prefix = options?.prefix ?? "";
		const suffix = options?.suffix ?? "";
		if (
			prefix.includes("/") ||
			prefix.includes("\\") ||
			prefix.includes("\0") ||
			suffix.includes("/") ||
			suffix.includes("\\") ||
			suffix.includes("\0")
		) {
			return err(new FileError("invalid", "Temp file prefix and suffix must not contain path separators"));
		}
		const epoch = this.cleanupEpoch;
		const directory = await this.createTempDir("tmp-", context);
		if (!directory.ok) return directory;
		const target = join(directory.value, `${prefix}${randomUUID()}${suffix}`);
		if (dirname(target) !== directory.value) {
			return err(new FileError("invalid", "Invalid temporary directory", target));
		}
		const created = await fileOperation(target, context, async () => {
			await writeFile(target, "", { flag: "wx" });
			return target;
		});
		if (created.ok) {
			if (this.cleanupEpoch !== epoch) {
				await removeTempDirectory(directory.value);
				return err(new FileError("aborted", "aborted", target));
			}
			this.ownedTempDirs.add(directory.value);
		} else {
			await removeTempDirectory(directory.value);
		}
		return created;
	}
	exec(
		command: string | readonly string[],
		options: ShellExecOptions | undefined,
		context: Context,
	): Promise<Result<ShellExecResult, ExecutionError>> {
		const epoch = this.cleanupEpoch;
		return runCommand(
			{
				cwd: () => this.cwd,
				...(this.shellPath === undefined ? {} : { shellPath: this.shellPath }),
				...(this.shellEnv === undefined ? {} : { shellEnv: this.shellEnv }),
				resolve: (path) => this.resolvePath(path),
				createTempFile: (options, context) => this.createTempFile(options, context),
				processes: this.processes,
				isCleanedUp: () => this.cleanupEpoch !== epoch,
			},
			command,
			options,
			context,
		);
	}
	async cleanup(_context?: Context): Promise<void> {
		this.cleanupEpoch++;
		for (const child of this.processes) terminate(child);
		const dirs = [...this.ownedTempDirs];
		this.ownedTempDirs.clear();
		await Promise.all(dirs.map(removeTempDirectory));
	}
}
