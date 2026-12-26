import {
	createCipheriv,
	createDecipheriv,
	createHash,
	createHmac,
	hkdfSync,
	randomBytes,
	randomUUID,
} from "node:crypto";
import { constants, type BigIntStats } from "node:fs";
import { link, lstat, mkdir, mkdtemp, open, readdir, rename, rm, unlink, rmdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Type, type Static } from "typebox";
import { Check } from "typebox/value";
import { isRecord, parseJson } from "../json.ts";

const chunkSize = 256 * 1024;
const manifestLimit = 32 * 1024 * 1024;
const part = Type.Object({
	path: Type.String(),
	mode: Type.Integer(),
	directory: Type.Boolean(),
	chunks: Type.Array(Type.String({ pattern: "^[a-f0-9]{64}$" })),
});
const indexSchema = Type.Object({
	version: Type.Literal(1),
	writer: Type.String(),
	origin: Type.String(),
	revision: Type.Integer(),
	createdAt: Type.Integer(),
	files: Type.Array(part),
});
type Index = Static<typeof indexSchema>;

export interface ReplicaLocation {
	/** An existing private directory on a filesystem with atomic directory rename. Hard links save space. */
	readonly directory: string;
	/** Keep this random secret (at least 32 bytes) separately. Losing it makes the files unreadable. */
	readonly key: Uint8Array;
}
export interface ReplicaFile {
	/** Relative path in the restored tree. Use forward slashes. */
	readonly path: string;
	/** Source file or directory. Directories are recorded without walking them. */
	readonly source: string;
}
export interface ReplicaWrite extends ReplicaLocation {
	readonly writer: string;
	readonly origin: string;
	readonly files: Iterable<ReplicaFile> | AsyncIterable<ReplicaFile>;
	/** Require this parent revision, or zero for the first write. */
	readonly after?: number;
	readonly signal?: AbortSignal;
}
export type ReplicaRevision = Pick<Index, "origin" | "revision" | "writer" | "createdAt">;

function safe(path: string) {
	if (
		path.length === 0 ||
		!path.isWellFormed() ||
		path.includes("\\") ||
		path.includes(":") ||
		path.includes("\0") ||
		path.split("/").some((s) => !s || s === "." || s === ".." || /[ .]$/.test(s))
	)
		throw new Error("Invalid replica path");
	return path;
}
function address(directory: string, rev: number) {
	if (!Number.isSafeInteger(rev) || rev < 1) throw new RangeError("Invalid replica revision");
	return join(directory, `rev-${rev}`);
}
const overhead = 12 + 16;
class DamagedBlock extends Error {}
function vault(key: Uint8Array) {
	if (key.byteLength < 32) throw new Error("Use a replica key of at least 32 bytes");
	const derive = (info: string) => Buffer.from(hkdfSync("sha256", key, "tome-replica-v1", info, 32));
	const aes = derive("contents"),
		name = derive("names");
	return {
		id: (data: Uint8Array) => createHmac("sha256", name).update(data).digest("hex"),
		seal(label: string, data: Uint8Array) {
			const iv = randomBytes(12);
			const cipher = createCipheriv("aes-256-gcm", aes, iv);
			cipher.setAAD(Buffer.from(label));
			const ciphertext = Buffer.concat([cipher.update(data), cipher.final()]);
			return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]);
		},
		open(label: string, data: Buffer) {
			if (data.length < overhead) throw new DamagedBlock("Replica integrity failure");
			const cipher = createDecipheriv("aes-256-gcm", aes, data.subarray(0, 12));
			cipher.setAAD(Buffer.from(label));
			cipher.setAuthTag(data.subarray(12, overhead));
			try {
				return Buffer.concat([cipher.update(data.subarray(overhead)), cipher.final()]);
			} catch {
				throw new DamagedBlock("Could not authenticate backup. Check the original key and replica integrity.");
			}
		},
	};
}

async function requireDirectory(path: string) {
	if (!(await lstat(path)).isDirectory()) throw new Error("Expected a private replica directory");
}
async function syncDirectory(path: string) {
	if (process.platform === "win32") return;
	const fd = await open(path, "r");
	try {
		await fd.sync();
	} finally {
		await fd.close();
	}
}
async function create(path: string, data: Uint8Array) {
	const file = await open(path, "wx", 0o600);
	try {
		await file.writeFile(data);
		await file.sync();
	} finally {
		await file.close();
	}
}
function unchanged(before: BigIntStats, after: BigIntStats) {
	if (
		before.dev !== after.dev ||
		before.ino !== after.ino ||
		before.ctimeNs !== after.ctimeNs ||
		before.mtimeNs !== after.mtimeNs ||
		before.size !== after.size
	)
		throw new Error("Source changed during backup");
}
async function regular(path: string, expected?: BigIntStats) {
	const original = expected ?? (await lstat(path, { bigint: true }));
	if (!original.isFile()) throw new Error("Expected a regular file");
	const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	try {
		const stat = await handle.stat({ bigint: true });
		if (!stat.isFile()) throw new Error("Expected a regular file");
		unchanged(original, stat);
		return { handle, stat };
	} catch (error) {
		await handle.close();
		throw error;
	}
}
async function load(path: string, max: number) {
	const { handle, stat } = await regular(path);
	try {
		if (stat.size > max) throw new Error("Replica file exceeds its size limit");
		const data = Buffer.alloc(Number(stat.size));
		let done = 0;
		while (done < data.length) {
			const { bytesRead } = await handle.read(data, done, data.length - done);
			if (!bytesRead) throw new Error("Replica file is incomplete");
			done += bytesRead;
		}
		return data;
	} finally {
		await handle.close();
	}
}
/** Return candidate revision numbers, newest first. Authenticate a revision before trusting its contents. */
export async function listReplicaRevisions(directory: string): Promise<number[]> {
	await requireDirectory(directory);
	return (await readdir(directory))
		.filter((x) => /^rev-[1-9][0-9]*$/.test(x))
		.map((x) => Number(x.slice(4)))
		.filter(Number.isSafeInteger)
		.sort((a, b) => b - a);
}
async function readIndex(location: ReplicaLocation, rev: number) {
	const path = address(location.directory, rev);
	await requireDirectory(path);
	const data = await load(join(path, "index"), manifestLimit);
	const body = vault(location.key).open(`index-${rev}`, data);
	const index = parseJson(body.toString("utf8"));
	if (!Check(indexSchema, index) || index.revision !== rev) throw new Error("Invalid replica manifest");
	return { ...index, manifestId: createHash("sha256").update(data).digest("hex") };
}
function summary({ origin, revision, writer, createdAt }: Index): ReplicaRevision {
	return { origin, revision, writer, createdAt };
}
/** Inspect the newest authenticated revision without transferring its data. */
export async function readReplica(location: ReplicaLocation): Promise<ReplicaRevision | undefined> {
	const [rev] = await listReplicaRevisions(location.directory);
	return rev === undefined ? undefined : summary(await readIndex(location, rev));
}

async function* blocks(path: string, expected: BigIntStats, signal?: AbortSignal) {
	const { handle, stat } = await regular(path, expected);
	try {
		let remaining = stat.size;
		while (remaining > 0n) {
			signal?.throwIfAborted();
			const bytes = Buffer.allocUnsafe(Math.min(chunkSize, Number(remaining)));
			let used = 0;
			while (used < bytes.length) {
				const { bytesRead } = await handle.read(bytes, used, bytes.length - used);
				if (!bytesRead) throw new Error("Source changed during backup");
				used += bytesRead;
			}
			remaining -= BigInt(used);
			yield bytes;
		}
		// Atomic editor saves replace the path while the old handle can still be read.
		unchanged(stat, await lstat(path, { bigint: true }));
	} finally {
		await handle.close();
	}
}

async function reusable(storage: ReturnType<typeof vault>, source: string, id: string, bytes: Buffer) {
	const info = await lstat(source).catch((error) => {
		if (isRecord(error) && error.code === "ENOENT") return;
		throw error;
	});
	if (!info) return false;
	if (!info.isFile()) throw new Error("Replica block integrity failure");
	if (info.size !== bytes.length + overhead) return false;
	try {
		return storage.open(id, await load(source, info.size)).equals(bytes);
	} catch (error) {
		if (error instanceof DamagedBlock) return false;
		throw error;
	}
}
async function reuse(storage: ReturnType<typeof vault>, id: string, source: string, destination: string) {
	let copy = false;
	try {
		await link(source, destination);
	} catch (error) {
		if (
			!isRecord(error) ||
			!["EMLINK", "EOPNOTSUPP", "ENOTSUP", "ENOSYS", "EPERM", "EXDEV"].includes(String(error.code))
		)
			throw error;
		copy = true;
	}
	// A producer may yield for a long time between checking a block and linking it.
	const bytes = await load(copy ? source : destination, chunkSize + overhead);
	storage.open(id, bytes);
	if (!copy) return 0;
	await create(destination, bytes);
	return bytes.length - overhead;
}
/** Publish one consistent set of inputs. A failed upload leaves the last visible revision intact. */
export async function writeReplica(options: ReplicaWrite): Promise<ReplicaRevision & { bytesSent: number }> {
	const { directory, key, origin, writer, signal } = options;
	const storage = vault(key);
	if (!writer.trim() || !origin.trim()) throw new Error("Missing replica writer or origin");
	const [head] = await listReplicaRevisions(directory);
	const prior = head ? await readIndex(options, head) : undefined;
	if (prior && prior.writer !== writer)
		throw new Error("This backup already belongs to a different writer. Choose another folder.");
	if (options.after !== undefined && options.after !== (head ?? 0)) throw new Error("The replica has advanced");
	const revision = (head ?? 0) + 1;
	const stage = await mkdtemp(join(directory, ".writing-"));
	let bytesSent = 0;
	try {
		const paths = new Map<string, boolean>();
		const files: Index["files"] = [];
		const reused = new Set(prior?.files.flatMap((x) => x.chunks));
		const stored = new Set<string>();
		const links = new Map<string, string>();
		for await (const entry of options.files) {
			signal?.throwIfAborted();
			const path = safe(entry.path);
			if (paths.has(path)) throw new Error("Duplicate replica path");
			const stat = await lstat(entry.source, { bigint: true });
			paths.set(path, stat.isDirectory());
			const chunks: string[] = [];
			if (!stat.isDirectory()) {
				for await (const data of blocks(entry.source, stat, signal)) {
					const id = storage.id(data);
					chunks.push(id);
					if (stored.has(id)) continue;
					const dest = join(stage, id);
					const previous = head && reused.has(id) ? join(address(directory, head), id) : undefined;
					if (previous && (await reusable(storage, previous, id, data))) {
						links.set(id, previous);
					} else {
						await create(dest, storage.seal(id, data));
						bytesSent += data.length;
					}
					stored.add(id);
				}
			}
			files.push({ path, directory: stat.isDirectory(), mode: Number(stat.mode & 0o700n), chunks });
		}
		for (const path of paths.keys()) {
			for (let i = path.indexOf("/"); i !== -1; i = path.indexOf("/", i + 1)) {
				if (paths.get(path.slice(0, i)) === false) throw new Error("Replica entry conflicts with a file");
			}
		}
		files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
		signal?.throwIfAborted();
		if ((await listReplicaRevisions(directory))[0] !== head) throw new Error("The replica has advanced");
		if (prior && !bytesSent && prior.origin === origin && JSON.stringify(files) === JSON.stringify(prior.files))
			return { ...summary(prior), bytesSent: 0 };
		for (const [id, source] of links) {
			signal?.throwIfAborted();
			bytesSent += await reuse(storage, id, source, join(stage, id));
		}
		const index: Index = { version: 1, writer, revision, origin, createdAt: Date.now(), files };
		const body = Buffer.from(JSON.stringify(index));
		if (body.length + overhead > manifestLimit) throw new Error("Replica manifest too large");
		await create(join(stage, "index"), storage.seal(`index-${revision}`, body));
		await syncDirectory(stage);
		signal?.throwIfAborted();
		await rename(stage, address(directory, revision));
		await syncDirectory(directory);
		return { ...summary(index), bytesSent };
	} finally {
		await rm(stage, { recursive: true, force: true });
	}
}

async function openRevision(options: ReplicaLocation & { revision?: number }) {
	const storage = vault(options.key);
	const rev = options.revision ?? (await listReplicaRevisions(options.directory))[0];
	if (options.revision !== undefined) await requireDirectory(options.directory);
	if (!rev) throw new Error("No backup found");
	const index = await readIndex(options, rev);
	const base = address(options.directory, rev);
	return {
		index,
		readBlock: async (id: string) => storage.open(id, await load(join(base, id), chunkSize + overhead)),
	};
}

/** Authenticate the selected manifest and every unique block without creating files or opening a workspace. */
export async function verifyReplica(
	options: ReplicaLocation & { revision?: number; signal?: AbortSignal },
): Promise<ReplicaRevision> {
	const { signal } = options;
	signal?.throwIfAborted();
	const { index, readBlock } = await openRevision(options);
	const checked = new Set<string>();
	for (const file of index.files) {
		safe(file.path);
		for (const id of file.chunks) {
			if (checked.has(id)) continue;
			signal?.throwIfAborted();
			await readBlock(id);
			checked.add(id);
		}
	}
	signal?.throwIfAborted();
	return summary(index);
}

export interface ReplicaRestore extends ReplicaLocation {
	readonly target: string;
	readonly revision?: number;
	readonly signal?: AbortSignal;
	/** Require the same authenticated manifest returned by a previous inspection. */
	readonly expectedManifest?: string;
	/** Select entries by their authenticated relative paths. Skipped blocks are not read or verified. */
	readonly filter?: (path: string, directory: boolean) => boolean;
}

/** Restore selected files into a new private directory. Verification failure or cancellation removes the partial copy. */
export async function restoreReplica(
	options: ReplicaRestore,
): Promise<ReplicaRevision & { readonly manifestId: string }> {
	const { target, filter, signal } = options;
	signal?.throwIfAborted();
	const { index, readBlock } = await openRevision(options);
	if (options.expectedManifest !== undefined && options.expectedManifest !== index.manifestId)
		throw new Error("The backup changed. Review the selected revision again.");
	await mkdir(target, { mode: 0o700 });
	try {
		for (const file of index.files) {
			signal?.throwIfAborted();
			const name = safe(file.path);
			if (filter && !filter(name, file.directory)) continue;
			const path = join(target, name);
			await mkdir(dirname(path), { recursive: true, mode: 0o700 });
			if (file.directory) {
				await mkdir(path, { mode: 0o700 });
				continue;
			}
			const dest = await open(path, "wx", 0o600 | (file.mode & 0o100));
			try {
				for (const id of file.chunks) {
					signal?.throwIfAborted();
					const bytes = await readBlock(id);
					signal?.throwIfAborted();
					await dest.writeFile(bytes);
				}
				await dest.sync();
			} finally {
				await dest.close();
			}
		}
		await syncDirectory(target);
		signal?.throwIfAborted();
		return { ...summary(index), manifestId: index.manifestId };
	} catch (error) {
		await rm(target, { recursive: true, force: true });
		throw error;
	}
}

/** Verify the newest backup before retiring older revisions for this writer. */
export async function pruneReplicas(options: ReplicaLocation & { writer: string; keep: number }): Promise<number[]> {
	if (!Number.isSafeInteger(options.keep) || options.keep < 1) throw new RangeError("Keep at least one revision");
	const list = await listReplicaRevisions(options.directory);
	const latest = list[0];
	if (latest === undefined || list.length <= options.keep) return [];
	const verified = await verifyReplica({ directory: options.directory, key: options.key, revision: latest });
	if (verified.writer !== options.writer) throw new Error("Unrelated replica writer");
	const removed: number[] = [];
	for (const rev of list.slice(options.keep).reverse()) {
		const index = await readIndex(options, rev);
		if (index.writer !== options.writer) throw new Error("Unrelated replica writer");
		const path = address(options.directory, rev);
		const known = new Set(index.files.flatMap((file) => file.chunks));
		const children = await readdir(path);
		if (children.some((x) => x !== "index" && !known.has(x))) throw new Error("Unexpected file in replica directory");
		// Retire the complete revision before deleting any blocks. A crash cannot leave a torn revision visible.
		const retired = join(options.directory, `.retired-${randomUUID()}`);
		await rename(path, retired);
		await syncDirectory(options.directory);
		for (const child of children) await unlink(join(retired, child));
		await rmdir(retired);
		removed.push(rev);
	}
	await syncDirectory(options.directory);
	return removed;
}
