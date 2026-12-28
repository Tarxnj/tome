import { mkdtemp, mkdir, readFile, readdir, rm, writeFile, symlink, rename, truncate } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeManifest } from "../src/backup/manifest.ts";
import { randomBytes } from "node:crypto";
import { it, expect, onTestFinished, vi, afterEach } from "vitest";
import {
	verifyReplica,
	writeReplica,
	restoreReplica,
	readReplica,
	listReplicaRevisions,
	pruneReplicas,
} from "../src/backup/node.ts";

type Operation = "open" | "link" | "lstat" | "rmdir";
const io = vi.hoisted<{ shortRead?: string; before?: (op: Operation, path: string) => Promise<void> }>(() => ({}));
vi.mock("node:fs/promises", async (load) => {
	const fs = await load<typeof import("node:fs/promises")>();
	return {
		...fs,
		async rmdir(...args: Parameters<typeof fs.rmdir>) {
			await io.before?.("rmdir", String(args[0]));
			return fs.rmdir(...args);
		},
		async open(...args: Parameters<typeof fs.open>) {
			await io.before?.("open", String(args[0]));
			const fd = await fs.open(...args);
			if (String(args[0]) === io.shortRead)
				vi.spyOn(fd, "read").mockResolvedValueOnce({ bytesRead: 0, buffer: Buffer.alloc(0) });
			return fd;
		},
		async link(...args: Parameters<typeof fs.link>) {
			await io.before?.("link", String(args[0]));
			return fs.link(...args);
		},
		async lstat(...args: Parameters<typeof fs.lstat>) {
			await io.before?.("lstat", String(args[0]));
			return fs.lstat(...args);
		},
	};
});
afterEach(() => {
	delete io.shortRead;
	delete io.before;
});

async function fixture() {
	const dir = await mkdtemp(join(tmpdir(), "replica-"));
	onTestFinished(() => rm(dir, { recursive: true, force: true }));
	const directory = join(dir, "backup"),
		file = join(dir, "draft"),
		key = randomBytes(32);
	await mkdir(directory);
	await writeFile(file, Buffer.alloc(1024 * 1024, 1));
	const source = { directory, key, writer: "first", origin: "/home/user", files: [{ path: "draft", source: file }] };
	return { dir, source, file, target: join(dir, "other") };
}
it("publishes incremental generations, skips an identical retry and restores only verified data", async () => {
	const { source, file, target } = await fixture();
	expect(await readReplica(source)).toBeUndefined();
	const first = await writeReplica(source);
	expect(first.bytesSent).toBeGreaterThan(0);
	expect(await writeReplica(source)).toMatchObject({ revision: first.revision, bytesSent: 0 });
	const updated = await readFile(file);
	updated[1] = 2;
	await writeFile(file, updated);
	const second = await writeReplica(source);
	expect(second.revision).toBe(2);
	expect(second.bytesSent).toBeGreaterThan(0);
	expect(second.bytesSent).toBeLessThan(updated.byteLength);
	expect(await restoreReplica({ ...source, target })).toMatchObject({ origin: source.origin, revision: 2 });
	expect((await readFile(join(target, "draft"))).equals(updated)).toBe(true);
	await expect(restoreReplica({ ...source, target })).rejects.toThrow();
	await expect(writeReplica({ ...source, writer: "other" })).rejects.toThrow(/writer/);
	await expect(readReplica({ ...source, key: randomBytes(32) })).rejects.toThrow(/authenticate/);
});
it("keeps the previous revision when a producer stops early and rejects unsafe paths", async () => {
	const { source, file, target } = await fixture();
	await writeReplica(source);
	async function* broken() {
		yield { path: "new", source: file };
		throw new Error("disconnected");
	}
	await expect(writeReplica({ ...source, files: broken() })).rejects.toThrow("disconnected");
	for (const path of ["../draft", "a/b/../../draft", "C:\\data", "/file", "a//b"]) {
		await expect(writeReplica({ ...source, files: [{ path, source: file }] })).rejects.toThrow();
	}
	expect((await readReplica(source))?.revision).toBe(1);
	await restoreReplica({ ...source, target });
	expect(await readdir(target)).toEqual(["draft"]);
});
it("will not publish changed data under a stale revision, follow links, or publish a tampered restore", async () => {
	const { source, file, target } = await fixture();
	await writeReplica(source);
	const revision = join(source.directory, "rev-1");
	await writeFile(file, "changed");
	await expect(writeReplica({ ...source, after: 0 })).rejects.toThrow();
	if (process.platform !== "win32") {
		const link = `${file}.link`;
		await symlink(file, link);
		await expect(writeReplica({ ...source, files: [{ path: "draft", source: link }] })).rejects.toThrow();
	}
	const chunk = (await readdir(revision)).find((name) => /^[a-f0-9]{64}$/.test(name));
	if (!chunk) throw new Error("Missing chunk");
	await writeFile(join(revision, chunk), "bad");
	await expect(restoreReplica({ ...source, target })).rejects.toThrow(/integrity/);
	await expect(readdir(target)).rejects.toMatchObject({ code: "ENOENT" });
});

it("keeps paths and contents private, verifies the key, and prunes only an enrolled writer's revisions", async () => {
	const { source, file, target } = await fixture();
	await writeFile(file, "a private note");
	await writeReplica(source);
	const first = join(source.directory, "rev-1");
	expect((await readFile(join(first, "index"))).includes("draft")).toBe(false);
	for (const name of await readdir(first))
		expect((await readFile(join(first, name))).includes("a private note")).toBe(false);
	await writeFile(file, "changed");
	await writeReplica(source);
	await writeFile(file, "changed again");
	await writeReplica(source);
	await expect(pruneReplicas({ ...source, keep: 0 })).rejects.toThrow();
	await expect(pruneReplicas({ ...source, writer: "wrong", keep: 1 })).rejects.toThrow();
	expect(await pruneReplicas({ ...source, keep: 2 })).toEqual([1]);
	await expect(restoreReplica({ ...source, target, revision: 1 })).rejects.toThrow();
	await restoreReplica({ ...source, target, revision: 2 });
	expect(await readFile(join(target, "draft"), "utf8")).toBe("changed");
});
it("allows one concurrent writer to advance a revision and refuses invalid trees", async () => {
	const { source, file } = await fixture();
	await expect(
		writeReplica({ ...source, files: [...source.files, { path: "draft/inner", source: file }] }),
	).rejects.toThrow();
	const results = await Promise.allSettled([
		writeReplica({ ...source, after: 0 }),
		writeReplica({ ...source, after: 0, writer: "second" }),
	]);
	expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
	expect((await readReplica(source))?.revision).toBe(1);
});
it("repairs an unreadable inherited block and never reports a corrupted revision as unchanged", async () => {
	const { source, target, file } = await fixture();
	await writeReplica(source);
	const revision = join(source.directory, "rev-1");
	const id = (await readdir(revision)).find((name) => name.length === 64);
	if (!id) throw new Error("Missing data");
	const path = join(revision, id);
	const bytes = await readFile(path);
	bytes[100] = 23 + (bytes[100] ?? 0);
	await writeFile(path, bytes);
	await expect(restoreReplica({ ...source, target })).rejects.toThrow(/integrity/);
	const saved = await writeReplica({ ...source, after: 1 });
	expect(saved.revision).toBe(2);
	expect(saved.bytesSent).toBe(256 * 1024);
	await restoreReplica({ ...source, target });
	expect((await readFile(join(target, "draft"))).equals(await readFile(file))).toBe(true);
});
it("rejects symlinks inserted as inherited blocks without reading their contents", async () => {
	if (process.platform === "win32") return;
	const { source, file } = await fixture();
	await writeReplica(source);
	const revision = join(source.directory, "rev-1");
	const id = (await readdir(revision)).find((name) => name.length === 64);
	if (!id) throw new Error("Missing data");
	const path = join(revision, id);
	await rm(path);
	await symlink(file, path);
	await expect(writeReplica({ ...source, after: 1 })).rejects.toThrow(/regular file|integrity/);
	expect((await readReplica(source))?.revision).toBe(1);
});

it("retains empty directories and repairs a missing block from the source", async () => {
	const { source, file, target, dir } = await fixture();
	const empty = join(dir, "empty");
	await mkdir(empty);
	const params = { ...source, files: [...source.files, { path: "settings/empty", source: empty }] };
	await writeReplica(params);
	const first = join(source.directory, "rev-1");
	const block = (await readdir(first)).find((name) => name.length === 64);
	if (!block) throw Error("Missing block");
	await rm(join(first, block));
	expect(await writeReplica(params)).toMatchObject({ revision: 2, bytesSent: 256 * 1024 });
	await restoreReplica({ ...source, target });
	expect(await readdir(join(target, "settings", "empty"))).toEqual([]);
	expect((await readFile(join(target, "draft"))).equals(await readFile(file))).toBe(true);
});

it("copies verified ciphertext when links are unavailable and preserves permission errors", async () => {
	const { source, target, file } = await fixture();
	await writeReplica(source);
	const next = { ...source, origin: "new root" };
	for (const action of ["link", "lstat", "open"]) {
		const failure = Object.assign(new Error("Access denied"), { code: "EACCES" });
		io.before = async (op, path) => {
			if (op === action && /[a-f0-9]{64}$/.test(path)) throw failure;
		};
		await expect(writeReplica(next)).rejects.toBe(failure);
		expect(await readdir(source.directory)).toEqual(["rev-1"]);
	}
	io.before = async (op) => {
		if (op === "link") throw Object.assign(Error("No links"), { code: "EOPNOTSUPP" });
	};
	expect(await writeReplica(next)).toMatchObject({ revision: 2, bytesSent: 256 * 1024 });
	await restoreReplica({ ...source, target });
	expect((await readFile(join(target, "draft"))).equals(await readFile(file))).toBe(true);
});

it.each(["replace", "truncate", "grow"])("rejects a source that changes during backup (%s)", async (change) => {
	const { source, file } = await fixture();
	io.before = async (op, path) => {
		if (op !== "open") return;
		// Replace after the initial stat, before Windows locks the file. Resizes happen after the first block.
		if (change === "replace" ? path !== file : !/[a-f0-9]{64}$/.test(path)) return;
		delete io.before;
		if (change === "truncate") await truncate(file, 1);
		if (change === "grow") await truncate(file, 2 * 1024 * 1024);
		if (change === "replace") {
			const replacement = `${file}.new`;
			await writeFile(replacement, Buffer.alloc(1024 * 1024, 2));
			await rename(replacement, file);
		}
	};
	await expect(writeReplica(source)).rejects.toThrow(/changed during backup/);
	expect(await readdir(source.directory)).toEqual([]);
	expect((await writeReplica(source)).revision).toBe(1);
});

it.runIf(process.platform !== "win32")(
	"rejects and closes an input swapped for a directory between stat and open",
	async () => {
		const { source, file } = await fixture();
		io.before = async (op, path) => {
			if (op === "open" && path === file) {
				delete io.before;
				await rm(file);
				await mkdir(file);
			}
		};
		await expect(writeReplica(source)).rejects.toThrow(/regular file/);
		expect(await readdir(source.directory)).toEqual([]);
	},
);

it("rejects an identical retry overtaken by a newer save", async () => {
	const { source } = await fixture();
	await writeReplica(source);
	async function* delayed() {
		yield* source.files;
		await writeReplica({ ...source, origin: "a new project", after: 1 });
	}
	await expect(writeReplica({ ...source, files: delayed(), after: 1 })).rejects.toThrow(/advanced/);
	expect(await readReplica(source)).toMatchObject({ revision: 2, origin: "a new project" });
});

it.each(["link", "copy"])("does not publish an inherited block substituted during %s", async (mode) => {
	const { source, file, target } = await fixture();
	await writeReplica(source);
	io.before = async (op, path) => {
		if (op !== "link") return;
		delete io.before;
		const other = `${path}.next`;
		await writeFile(other, Buffer.alloc((await readFile(path)).length));
		await rename(other, path);
		if (mode === "copy") throw Object.assign(new Error("No links"), { code: "ENOTSUP" });
	};
	await expect(writeReplica({ ...source, origin: "other" })).rejects.toThrow(/integrity|changed/);
	expect(await readdir(source.directory)).toEqual(["rev-1"]);
	expect(await writeReplica(source)).toMatchObject({ revision: 2, bytesSent: 256 * 1024 });
	await restoreReplica({ ...source, target });
	expect((await readFile(join(target, "draft"))).equals(await readFile(file))).toBe(true);
});

it("keeps the last usable revision if the newest backup has unreadable data", async () => {
	const { source, file, target } = await fixture();
	await writeFile(file, "last usable");
	await writeReplica(source);
	await writeFile(file, "newer copy");
	await writeReplica(source);
	const newest = join(source.directory, "rev-2");
	const block = (await readdir(newest)).find((name) => name !== "index");
	if (!block) throw new Error("Expected a saved block");
	await truncate(join(newest, block), 0);
	await expect(pruneReplicas({ ...source, keep: 1 })).rejects.toThrow(/integrity/);
	await restoreReplica({ ...source, target, revision: 1 });
	expect(await readFile(join(target, "draft"), "utf8")).toBe("last usable");
	const repaired = await writeReplica(source);
	expect(repaired.bytesSent).toBeGreaterThan(0);
	expect(await pruneReplicas({ ...source, keep: 1 })).toEqual([1, 2]);
	await expect(verifyReplica(source)).resolves.toMatchObject({ revision: 3 });
});

it("does not remove unrelated files or publish duplicate paths and invalid backup inputs", async () => {
	const { source, file } = await fixture();
	await expect(readReplica({ ...source, directory: file })).rejects.toThrow(/directory/);
	await expect(writeReplica({ ...source, writer: " " })).rejects.toThrow(/writer/);
	await expect(writeReplica({ ...source, key: randomBytes(31) })).rejects.toThrow(/key/);
	await expect(writeReplica({ ...source, files: [...source.files, ...source.files] })).rejects.toThrow(/Duplicate/);
	expect(await readdir(source.directory)).toEqual([]);
	const files = ["notes/c", "notes/a", "notes/b"].map((path) => ({ path, source: file }));
	await writeReplica({ ...source, files });
	expect(await writeReplica({ ...source, files: files.reverse() })).toMatchObject({ revision: 1, bytesSent: 0 });
	await expect(verifyReplica({ ...source, revision: -1 })).rejects.toThrow(/revision/);
	expect(await pruneReplicas({ ...source, keep: 2 })).toEqual([]);
	await writeReplica({ ...source, origin: "moved" });
	const unrelated = join(source.directory, "rev-1", "keep.txt");
	await writeFile(unrelated, "unrelated");
	await expect(pruneReplicas({ ...source, keep: 1 })).rejects.toThrow(/Unexpected file/);
	expect(await readFile(unrelated, "utf8")).toBe("unrelated");
	await truncate(join(source.directory, "rev-2", "index"), 32 * 1024 * 1024 + 1);
	await expect(verifyReplica(source)).rejects.toThrow(/size limit/);
});

it("continues retention after an interruption removing the last part of an old revision", async () => {
	const { source, target } = await fixture();
	await writeReplica(source);
	await writeReplica({ ...source, origin: "second" });
	io.before = async (op) => {
		if (op === "rmdir") {
			delete io.before;
			throw new Error("Unmounted");
		}
	};
	await expect(pruneReplicas({ ...source, keep: 1 })).rejects.toThrow(/Unmounted/);
	expect((await readdir(source.directory)).filter((x) => x.startsWith("rev-"))).toEqual(["rev-2"]);
	await writeReplica({ ...source, origin: "third" });
	expect(await pruneReplicas({ ...source, keep: 1 })).toEqual([2]);
	expect(await restoreReplica({ ...source, target })).toMatchObject({ revision: 3 });
});

it("can check the chosen key, revision and every linked block without writing to the backup drive", async () => {
	const { source, file } = await fixture();
	const { directory } = source;
	await expect(verifyReplica(source)).rejects.toThrow(/No backup/);
	await writeReplica(source);
	await writeFile(file, "second revision");
	await writeReplica(source);
	const first = join(directory, "rev-1");
	const name = (await readdir(first)).find((n) => n !== "index");
	if (!name) throw new Error("No saved block");
	const list = await readdir(directory);
	await expect(verifyReplica(source)).resolves.toMatchObject({ revision: 2 });
	await expect(verifyReplica({ ...source, key: randomBytes(32) })).rejects.toThrow(/authenticate/);
	const signal = AbortSignal.abort(new Error("Unmounting"));
	await expect(verifyReplica({ ...source, signal })).rejects.toThrow("Unmounting");
	await expect(verifyReplica({ ...source, revision: 1 })).resolves.toMatchObject({ revision: 1 });
	await truncate(join(first, name), 50);
	await expect(verifyReplica({ ...source, revision: 1 })).rejects.toThrow(/authenticate/);
	await expect(verifyReplica(source)).resolves.toMatchObject({ revision: 2 });
	expect(await readdir(directory)).toEqual(list);
	expect((await readFile(join(first, name))).length).toBe(50);
});

it("can inspect one file in an older revision without opening the newest index or the omitted files", async () => {
	const { source, file, target, dir } = await fixture();
	const note = join(dir, "note");
	await writeFile(note, "first");
	const files = [...source.files, { path: "notes/readme", source: note }];
	await writeReplica({ ...source, files });
	await writeFile(note, "second");
	await writeReplica({ ...source, files });
	await mkdir(join(source.directory, "rev-099"));
	await mkdir(join(source.directory, "rev-9007199254740993"));
	await writeFile(join(source.directory, "rev-2", "index"), "corrupt");
	expect(await listReplicaRevisions(source.directory)).toEqual([2, 1]);
	await expect(readReplica(source)).rejects.toThrow(/integrity/);
	const found = await restoreReplica({ ...source, target, revision: 1, filter: (path) => path === "notes/readme" });
	expect(found.revision).toBe(1);
	expect(await readdir(target)).toEqual(["notes"]);
	expect(await readFile(join(target, "notes", "readme"), "utf8")).toBe("first");
	expect((await readFile(file)).length).toBeGreaterThan(0);
});

it("stops recovery between blocks, removes staged files and preserves existing destinations", async () => {
	const { source, target } = await fixture();
	await writeReplica(source);
	const stop = new AbortController();
	let count = 0;
	io.before = async (op, path) => {
		if (op === "open" && /[a-f0-9]{64}$/.test(path) && ++count === 2) stop.abort(new Error("unplugged"));
	};
	await expect(restoreReplica({ ...source, target, signal: stop.signal })).rejects.toThrow("unplugged");
	expect(count).toBe(2);
	await expect(readdir(target)).rejects.toMatchObject({ code: "ENOENT" });
	await mkdir(target);
	await expect(restoreReplica({ ...source, target, signal: stop.signal })).rejects.toThrow("unplugged");
	expect(await readdir(target)).toEqual([]);
});

it("binds a selective restore to the exact reviewed manifest before writing any files", async () => {
	const { dir, source, file, target } = await fixture();
	const other = { ...source, directory: join(dir, "other-drive") };
	await mkdir(other.directory);
	const time = vi.spyOn(Date, "now").mockReturnValue(10);
	try {
		await writeReplica(source);
		await writeFile(file, "replacement");
		await writeReplica(other);
	} finally {
		time.mockRestore();
	}
	expect(await readReplica(source)).toEqual(await readReplica(other));
	const review = await restoreReplica({ ...source, target: join(dir, "preview"), filter: () => false });
	const restore = { ...other, target, expectedManifest: review.manifestId };
	await expect(restoreReplica(restore)).rejects.toThrow(/changed/);
	await expect(readdir(target)).rejects.toMatchObject({ code: "ENOENT" });
	const full = await restoreReplica({ ...restore, directory: source.directory });
	expect(full.manifestId).toMatch(/^[0-9a-f]{64}$/);
	expect(full.manifestId).toBe(review.manifestId);
});

it("does not report a damaged block as an unchanged backup after a delayed producer", async () => {
	const { source } = await fixture();
	await writeReplica(source);
	const dir = join(source.directory, "rev-1");
	const block = (await readdir(dir)).find((entry) => entry !== "index");
	if (!block) throw Error("Block missing");
	const location = join(dir, block);
	async function* delayed() {
		yield* source.files;
		await truncate(location, 0);
	}
	await expect(writeReplica({ ...source, files: delayed() })).rejects.toThrow(/integrity|changed/i);
	expect(await listReplicaRevisions(source.directory)).toEqual([1]);
});
it("keeps every revision if one of the retired candidates belongs to another writer", async () => {
	const { dir, source } = await fixture();
	for (const origin of ["initial", "other", "last"]) await writeReplica({ ...source, origin });
	const directory = join(dir, "different");
	await mkdir(directory);
	for (const origin of ["before", "now"]) await writeReplica({ ...source, directory, origin, writer: "another" });
	await rm(join(source.directory, "rev-2"), { recursive: true });
	await rename(join(directory, "rev-2"), join(source.directory, "rev-2"));
	await expect(pruneReplicas({ ...source, keep: 1 })).rejects.toThrow(/Unrelated/);
	expect(await listReplicaRevisions(source.directory)).toEqual([3, 2, 1]);
});

it("refuses a short manifest read, then accepts an intact retry", async () => {
	const { source } = await fixture();
	await writeReplica(source);
	io.shortRead = join(source.directory, "rev-1", "index");
	await expect(readReplica(source)).rejects.toThrow("Replica file is incomplete");
	delete io.shortRead;
	await expect(readReplica(source)).resolves.toMatchObject({ revision: 1 });
});
it("rejects malformed manifests before restoring or pruning", () => {
	const draft = { path: "draft", mode: 384, directory: false, chunks: [] };
	const encoded = (...files: unknown[]) =>
		JSON.stringify({ version: 1, writer: "a", origin: "project", revision: 1, createdAt: 10, files });
	expect(() => decodeManifest("{}", 1)).toThrow(/manifest/);
	expect(() => decodeManifest(encoded(draft), 2)).toThrow(/manifest/);
	expect(() => decodeManifest(encoded(draft, draft), 1)).toThrow(/entry/);
	expect(() => decodeManifest(encoded(draft, { ...draft, path: "draft/text" }), 1)).toThrow(/conflicts/);
	expect(() => decodeManifest(encoded({ ...draft, directory: true, chunks: ["0".repeat(64)] }), 1)).toThrow(/entry/);
});
it("leaves no published or temporary revision if metadata exceeds the manifest budget", async () => {
	const { source } = await fixture();
	await expect(writeReplica({ ...source, files: [], origin: "x".repeat(32 * 1024 * 1024) })).rejects.toThrow(
		/manifest too large/,
	);
	expect(await readdir(source.directory)).toEqual([]);
});
it("skips unsupported directory syncs on Windows while retaining the revision", async () => {
	const { source } = await fixture();
	const opened: string[] = [];
	io.before = async (op, path) => {
		if (op === "open") opened.push(path);
	};
	vi.stubGlobal("process", Object.create(process, { platform: { value: "win32" } }));
	try {
		expect(await writeReplica({ ...source, files: [] })).toMatchObject({ revision: 1 });
		expect(opened).not.toContain(source.directory);
	} finally {
		vi.unstubAllGlobals();
	}
});

it("checks the head again after verifying a no-change retry", async () => {
	const { source } = await fixture();
	await writeReplica(source);
	const index = join(source.directory, "rev-1", "index");
	let opens = 0;
	io.before = async (op, path) => {
		if (op !== "open" || path !== index || ++opens !== 2) return;
		delete io.before;
		await writeReplica({ ...source, origin: "concurrent" });
	};
	await expect(writeReplica({ ...source, signal: new AbortController().signal })).rejects.toThrow(/advanced/);
	expect(await readReplica(source)).toMatchObject({ revision: 2, origin: "concurrent" });
});
