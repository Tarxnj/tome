import { createHash } from "node:crypto";
import { lstat, realpath, opendir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { createRefreshingView, type ResourceView } from "../client/resource-view.ts";
import { notifyObserver } from "../state/observer.ts";
import { fileRevision } from "./revision.ts";
import { watchFiles, type FileWatch, type FileWatchOptions } from "./watch.ts";

export interface DirectoryEntry {
	/** Relative path with forward slashes. Symbolic links are listed without reading the target. */
	readonly path: string;
	readonly kind: "directory" | "file" | "link" | "other";
	readonly revision: string;
	readonly bytes: number;
}

export interface DirectorySnapshot {
	readonly recursive: boolean;
	readonly revision: string;
	readonly entries: readonly DirectoryEntry[];
}

export interface DirectoryScanOptions {
	readonly recursive?: boolean;
	readonly maxEntries?: number;
	readonly signal?: AbortSignal;
}
export interface DirectoryWatchOptions
	extends Omit<DirectoryScanOptions, "signal">,
		Omit<FileWatchOptions, "onChange" | "maxPaths"> {
	/** Periodic reconciliation still runs without native watches. Defaults to 15 seconds. */
	readonly pollIntervalMs?: number;
}

const fileName = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

async function canonical(path: string) {
	const info = await lstat(path, { bigint: true });
	if (!info.isDirectory() || (await realpath(path)) !== path) throw Error("Expected a canonical folder.");
	return info;
}
async function inventory(
	root: string,
	{ recursive = true, maxEntries = 100_000, signal }: DirectoryScanOptions,
	watch?: FileWatch,
): Promise<DirectorySnapshot> {
	signal?.throwIfAborted();
	if (!Number.isSafeInteger(maxEntries) || maxEntries < 1) throw new RangeError("Invalid directory entry limit.");
	const entries: DirectoryEntry[] = [];
	const base = resolve(root);
	const top = await canonical(base);
	const rootVersion = fileRevision(top);
	const pending = [{ name: "", dev: top.dev, revision: rootVersion }];
	async function verify(folder: (typeof pending)[number]) {
		const current = await canonical(join(base, folder.name));
		if (current.dev !== folder.dev || fileRevision(current) !== folder.revision)
			throw new Error("Folder changed during enumeration. Refresh to retry.");
	}
	for (const folder of pending) {
		signal?.throwIfAborted();
		const name = folder.name;
		const parent = join(base, name);
		if (name) await verify(folder);
		signal?.throwIfAborted();
		watch?.trackDirectory(parent);
		// Read names byte-for-byte. A lossy decode could point lstat at a different file.
		const directory = await opendir(parent, { encoding: "latin1" });
		for await (const child of directory) {
			signal?.throwIfAborted();
			if (entries.length >= maxEntries) throw new RangeError("Directory entry limit exceeded.");
			const part = fileName.decode(Buffer.from(child.name, "latin1"));
			const path = name ? `${name}/${part}` : part;
			const info = await lstat(join(parent, part), { bigint: true });
			const kind = info.isDirectory()
				? "directory"
				: info.isFile()
					? "file"
					: info.isSymbolicLink()
						? "link"
						: "other";
			const revision = fileRevision(info);
			if (kind === "directory" && recursive) pending.push({ name: path, dev: info.dev, revision });
			const bytes = Number(info.size);
			if (!Number.isSafeInteger(bytes)) throw new RangeError("File size exceeds the safe range.");
			entries.push(Object.freeze({ path, kind, revision, bytes }));
		}
	}
	// A nested edit can change an already listed parent without changing the root.
	for (const folder of pending.reverse()) {
		signal?.throwIfAborted();
		await verify(folder);
	}
	signal?.throwIfAborted();
	entries.sort((a, b) => (a.path === b.path ? 0 : a.path < b.path ? -1 : 1));
	const digest = createHash("sha256").update(rootVersion).update(String(recursive));
	for (const entry of entries) digest.update(JSON.stringify(entry));
	return Object.freeze({ entries: Object.freeze(entries), revision: digest.digest("hex"), recursive });
}

/** Enumerate a permitted canonical tree. A failed or incomplete scan never produces a partial inventory. */
export function scanDirectory(root: string, options: DirectoryScanOptions = {}) {
	return inventory(root, options);
}

/** Reread metadata even if a filesystem notification was lost. */
export async function verifyDirectory(
	root: string,
	snapshot: DirectorySnapshot,
	options: Omit<DirectoryScanOptions, "recursive"> = {},
) {
	return (await scanDirectory(root, { ...options, recursive: snapshot.recursive })).revision === snapshot.revision;
}

/** Subscribe to complete snapshots. The last reader cancels the scan and releases every watch and poll timer. */
export function watchDirectory(root: string, options: DirectoryWatchOptions): ResourceView<DirectorySnapshot> {
	let startScan: (() => FileWatch) | undefined;
	return createRefreshingView(
		async (last, signal) => {
			try {
				const snapshot = await inventory(root, { ...options, signal }, startScan?.());
				return last.status === "ready" && snapshot.revision === last.value.revision ? last.value : snapshot;
			} catch (error) {
				if (!signal.aborted) notifyObserver(() => options.onError(error));
				throw error;
			}
		},
		{
			pollIntervalMs: options.pollIntervalMs ?? 15_000,
			onListenerError: options.onError,
			subscribe(onChange) {
				let files: FileWatch | undefined;
				startScan = () => {
					files?.close();
					files = watchFiles(root, {
						...options,
						maxPaths: Math.min(Number.MAX_SAFE_INTEGER, 2 * (options.maxEntries ?? 100_000) + 1),
						onChange,
					});
					return files;
				};
				return () => {
					startScan = undefined;
					files?.close();
				};
			},
		},
	);
}
