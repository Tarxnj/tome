import * as fs from "node:fs/promises";
import { mkdtemp, realpath, writeFile, rename, symlink, rm, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, it, onTestFinished, vi } from "vitest";
import { scanDirectory, verifyDirectory, watchDirectory, readStableFile } from "@tome/kit/files";

vi.mock("node:fs/promises", async (original) => ({ ...(await original<typeof fs>()) }));

async function directory() {
	const root = await realpath(await mkdtemp(join(tmpdir(), "tome-directory-")));
	onTestFinished(() => rm(root, { recursive: true, force: true }));
	await mkdir(join(root, "files"));
	await writeFile(join(root, "a"), "simple");
	await writeFile(join(root, "files", "name"), "saved");
	return root;
}

it("returns deterministic complete or shallow inventories with revisions usable by stable readers", async () => {
	const root = await directory();
	const snapshot = await scanDirectory(root);
	expect(snapshot.entries.map((entry) => entry.path)).toEqual(["a", "files", "files/name"]);
	expect((await scanDirectory(root, { recursive: false })).entries.map((entry) => entry.path)).toEqual(["a", "files"]);
	expect(Object.isFrozen(snapshot.entries)).toBe(true);
	expect(await verifyDirectory(root, snapshot)).toBe(true);
	const prior = snapshot.entries[2];
	if (!prior) throw Error("file missing");
	const file = join(root, prior.path);
	expect((await readStableFile(file, 1, prior.revision)).toString()).toBe("saved");
	await writeFile(file, "another value");
	expect(await verifyDirectory(root, snapshot)).toBe(false);
	await expect(readStableFile(file, 1, prior.revision)).rejects.toThrow(/changed/);
	await expect(scanDirectory(root, { maxEntries: 2 })).rejects.toThrow(/limit/);
	await expect(scanDirectory(root, { maxEntries: 0 })).rejects.toThrow(RangeError);
	await expect(scanDirectory(root, { signal: AbortSignal.abort(Error("retired")) })).rejects.toThrow("retired");
});

it("does not descend into links or follow a swapped root", async () => {
	const root = await directory();
	const other = await directory();
	await writeFile(join(other, "secret"), "private");
	await symlink(other, join(root, "files", "shortcut"), "junction");
	const snapshot = await scanDirectory(root);
	expect(snapshot.entries.find((item) => item.path.endsWith("shortcut"))?.kind).toBe("link");
	expect(snapshot.entries.every((item) => !item.path.includes("secret"))).toBe(true);
	const path = join(root, "files");
	await rename(path, join(root, "stored"));
	await symlink(other, path, "junction");
	await expect(scanDirectory(path)).rejects.toThrow(/canonical/);
});

it("rejects a changed parent even when it was enumerated before the last child", async () => {
	const root = await directory();
	const parent = join(root, "files");
	const child = join(parent, "sub");
	await mkdir(child);
	const open = fs.opendir;
	const view = vi.spyOn(fs, "opendir").mockImplementation(async (path, options) => {
		if (path === child) {
			await writeFile(join(parent, "another"), "new");
			await fs.utimes(parent, 1, 1);
		}
		return open(path, options);
	});
	try {
		await expect(scanDirectory(root)).rejects.toThrow(/changed during enumeration/);
	} finally {
		view.mockRestore();
	}
	expect((await scanDirectory(root)).entries.map((entry) => entry.path)).toContain("files/another");
});

it("reconciles missed nested updates through manual refresh and scheduled scans after exhausting watchers", async () => {
	const root = await directory();
	const report = vi.fn();
	const changes = vi.fn();
	const view = watchDirectory(root, { maxDirectories: 1, delayMs: 10, pollIntervalMs: 160, onError: report });
	const stop = view.subscribe(changes);
	onTestFinished(stop);
	await view.refresh();
	expect(report).toHaveBeenCalledWith(expect.any(RangeError));
	expect(view.getSnapshot()).toEqual({ status: "ready", value: await scanDirectory(root) });
	const first = view.getSnapshot();
	await view.refresh();
	expect(view.getSnapshot()).toBe(first);
	for (let i = 0; i < 42; i++) await writeFile(join(root, "files", String(i)), String(i));
	const next = await scanDirectory(root);
	await vi.waitFor(() => expect(view.getSnapshot()).toEqual({ status: "ready", value: next }), { timeout: 4000 });
	await rename(join(root, "files", "name"), join(root, "files", "final"));
	await view.refresh();
	expect(view.getSnapshot()).toEqual({ status: "ready", value: await scanDirectory(root) });
	stop();
	expect(view.getSnapshot()).toEqual({ status: "loading" });
});

it("updates new or removed directories before the poll interval and clears failed snapshots", async () => {
	const root = await directory();
	const report = vi.fn();
	const view = watchDirectory(root, { maxEntries: 4, delayMs: 10, onError: report });
	const stop = view.subscribe(() => {});
	onTestFinished(stop);
	await view.refresh();
	await mkdir(join(root, "added"));
	await vi.waitFor(
		() =>
			expect(view.getSnapshot()).toMatchObject({
				status: "ready",
				value: { entries: expect.arrayContaining([expect.objectContaining({ path: "added", kind: "directory" })]) },
			}),
		{ timeout: 3500 },
	);
	await writeFile(join(root, "added", "file"), "more");
	await vi.waitFor(() => expect(view.getSnapshot().status).toBe("unavailable"), { timeout: 3500 });
	await rm(join(root, "added"), { recursive: true, force: true });
	await view.refresh();
	expect(view.getSnapshot()).toEqual({ status: "ready", value: await scanDirectory(root) });
});

it("keeps polling until a missing root becomes available and then tracks its children", async () => {
	const root = join(await directory(), "coming");
	const report = vi.fn();
	const view = watchDirectory(root, { delayMs: 10, pollIntervalMs: 100, onError: report });
	const stop = view.subscribe(() => {});
	onTestFinished(stop);
	await view.refresh();
	expect(view.getSnapshot()).toEqual({ status: "unavailable" });
	expect(report).toHaveBeenCalled();
	await mkdir(root);
	await writeFile(join(root, "added"), "first");
	const snapshot = await scanDirectory(root);
	await vi.waitFor(() => expect(view.getSnapshot()).toEqual({ status: "ready", value: snapshot }));
});

it("allows a tree at its entry limit without counting watched directory components as entries", async () => {
	const root = await directory();
	await mkdir(join(root, "empty"));
	const report = vi.fn();
	const view = watchDirectory(root, { maxEntries: 4, maxDirectories: 3, onError: report });
	const stop = view.subscribe(() => {});
	onTestFinished(stop);
	await view.refresh();
	expect(view.getSnapshot()).toEqual({ status: "ready", value: await scanDirectory(root) });
	expect(report).not.toHaveBeenCalled();
});

it("keeps a leading byte order mark and the Unicode replacement character in file names", async () => {
	const root = await directory();
	for (const name of ["\uFEFFalert", "\uFFFD", "测试"]) await writeFile(join(root, name), name);
	const { entries } = await scanDirectory(root);
	expect(entries.map((item) => item.path)).toEqual(["a", "files", "files/name", "测试", "\uFEFFalert", "\uFFFD"]);
});

it.skipIf(process.platform === "win32" || process.platform === "darwin")(
	"does not substitute another file when a name is not valid UTF-8",
	async () => {
		const root = await directory();
		await writeFile(join(root, "\uFFFD"), "first");
		await writeFile(Buffer.concat([Buffer.from(`${root}/`), Buffer.of(0xfe)]), "second");
		await expect(scanDirectory(root)).rejects.toThrow(/utf-8/i);
	},
);

it("retires an in-flight scan quietly when its last subscriber leaves", async () => {
	const root = await directory();
	const onError = vi.fn();
	const changed = vi.fn();
	const view = watchDirectory(root, { onError });
	const stop = view.subscribe(changed);
	const done = view.refresh();
	stop();
	await done;
	expect(changed).not.toHaveBeenCalled();
	expect(view.getSnapshot().status).toBe("loading");
	expect(onError).not.toHaveBeenCalled();
});

it.skipIf(process.platform === "win32")("reports named pipes without opening them", async () => {
	const root = await directory();
	execFileSync("mkfifo", [join(root, "input")]);
	const { entries } = await scanDirectory(root);
	expect(entries.find((entry) => entry.path === "input")?.kind).toBe("other");
});

it("rejects an unrepresentable byte count instead of returning a rounded size", async () => {
	const root = await directory();
	const stat = fs.lstat;
	const large = vi.spyOn(fs, "lstat").mockImplementation(async (path, opts) => {
		const info = await stat(path, opts);
		if (path === join(root, "a")) Object.assign(info, { size: 9007199254740993n });
		return info;
	});
	try {
		await expect(scanDirectory(root)).rejects.toThrow(/size exceeds/);
	} finally {
		large.mockRestore();
	}
});
