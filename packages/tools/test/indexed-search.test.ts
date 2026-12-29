import { mkdirSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { NodeExecutionEnv, FileError, type FileInfo } from "@tome/environments";
import { BACKGROUND_CONTEXT, withCancel } from "@tome/kit/context";
import { expect, it, onTestFinished, vi } from "vitest";
import { searchFiles } from "../src/coding/file-search.ts";

function directory() {
	const dataDir = mkdtempSync(join(tmpdir(), "tome-file-index-"));
	onTestFinished(() => rmSync(dataDir, { recursive: true, force: true }));
	return dataDir;
}

it("reports that an indexed filename or text result limit stopped the search", async () => {
	const dataDir = directory();
	const root = join(dataDir, "studio");
	mkdirSync(root);
	for (const name of ["north.txt", "south.txt"]) writeFileSync(join(root, name), "marker");
	const env = new NodeExecutionEnv({ cwd: root });
	try {
		for (const term of ["*.txt", /marker/]) {
			const result = await searchFiles(env, root, 1, term, BACKGROUND_CONTEXT);
			expect(result.details.count).toBe(1);
			expect(result.output[0]?.text).toContain("Search incomplete");
			const full = await searchFiles(env, root, 10, term, BACKGROUND_CONTEXT);
			expect(full.details.count).toBe(2);
			expect(full.output[0]?.text).not.toContain("Search incomplete");
			const exact = await searchFiles(env, root, 2, term, BACKGROUND_CONTEXT);
			expect(exact.details.count).toBe(2);
			expect(exact.output[0]?.text).not.toContain("Search incomplete");
		}
	} finally {
		await env.cleanup();
	}
});

it("reports an indexed line limit inside the requested file", async () => {
	const dataDir = directory();
	const file = join(dataDir, "report.txt");
	writeFileSync(file, "marker one\nmarker two");
	const env = new NodeExecutionEnv({ cwd: dataDir });
	try {
		const result = await searchFiles(env, file, 1, /marker/, BACKGROUND_CONTEXT);
		expect(result.details.count).toBe(1);
		expect(result.output[0]?.text).toContain("Search incomplete");
		const exact = await searchFiles(env, file, 2, /marker/, BACKGROUND_CONTEXT);
		expect(exact.details.count).toBe(2);
		expect(exact.output[0]?.text).not.toContain("Search incomplete");
		expect((await searchFiles(env, file, 10, /missing/, BACKGROUND_CONTEXT)).output[0]?.text).toContain("No matches");
	} finally {
		await env.cleanup();
	}
});

it("bounds and cancels indexed pattern matching", async () => {
	const dataDir = directory();
	const file = join(dataDir, "report.txt");
	writeFileSync(file, `${"a".repeat(100_000)}X`);
	const env = new NodeExecutionEnv({ cwd: dataDir });
	try {
		const result = await searchFiles(env, file, 1, /(a|aa)+$/, BACKGROUND_CONTEXT);
		expect(result.output[0]?.text).toContain("Search incomplete");
		expect(result.output[0]?.text).toContain("pattern exceeded the one second matching limit");
		const { context, cancel } = withCancel(BACKGROUND_CONTEXT);
		const reason = Error("Search cancelled");
		const timer = setTimeout(() => cancel(reason), 50);
		try {
			await expect(searchFiles(env, file, 1, /(a|aa)+$/, context)).rejects.toBe(reason);
		} finally {
			clearTimeout(timer);
		}
	} finally {
		await env.cleanup();
	}
});
it("finds files relative to an indexed subfolder and reports incomplete searches", async () => {
	const dataDir = directory();
	const root = join(dataDir, "studio");
	const folder = join(root, "pages");
	const file = join(folder, "assets", "Report.TXT");
	mkdirSync(join(folder, "assets"), { recursive: true });
	writeFileSync(file, "first line\nmarker");
	const env = new NodeExecutionEnv({ cwd: root });
	const search = async (path: string, term: string | RegExp) =>
		(await searchFiles(env, path, 20, term, BACKGROUND_CONTEXT)).output[0]?.text;
	try {
		expect(await search(file, /marker/)).toBe("pages/assets/Report.TXT:2: marker");
		expect(await search(folder, "assets/*.txt")).toBe("pages/assets/Report.TXT");
		expect(await search(folder, "nothing")).toBe("No files matched.");
		const read = vi.spyOn(env, "readTextFile");
		const denied = new FileError("permission_denied", "Read denied");
		read.mockResolvedValueOnce({ ok: false, error: denied });
		await expect(search(file, /marker/)).rejects.toBe(denied);
		read.mockResolvedValueOnce({ ok: false, error: denied });
		expect(await search(folder, /marker/)).toContain("Search incomplete");
		const aborted = new FileError("aborted", "Stopped");
		read.mockResolvedValueOnce({ ok: false, error: aborted });
		await expect(search(folder, /marker/)).rejects.toBe(aborted);
		const large = join(folder, "large.log");
		writeFileSync(large, "a".repeat(1024 * 1024 + 1));
		await expect(search(large, /missing/)).rejects.toThrow("1 MiB");
		expect(await search(folder, /marker/)).toMatch(/marker\nSearch incomplete/);
		vi.spyOn(env, "listFiles").mockResolvedValueOnce({ ok: true, value: { entries: [], truncated: true } });
		expect(await search(folder, "*.txt")).toContain("Search incomplete");
	} finally {
		await env.cleanup();
	}
});

it("matches a file against a recursive glob even when the user selected the file itself", async () => {
	const root = directory();
	const env = new NodeExecutionEnv({ cwd: root });
	onTestFinished(() => env.cleanup());
	const file = join(root, "draft.md");
	writeFileSync(file, "status");
	const result = await searchFiles(env, file, 4, /status/, BACKGROUND_CONTEXT, {}, { glob: "**/*.md" });
	expect(result.output[0]?.text).toBe("draft.md:1: status");
	expect((await searchFiles(env, file, 4, /status/, BACKGROUND_CONTEXT, {}, { glob: "**/*.txt" })).details.count).toBe(
		0,
	);
});

it("stops an unresponsive directory iterator and releases its handle", async () => {
	const root = directory();
	const env = new NodeExecutionEnv({ cwd: root });
	onTestFinished(() => env.cleanup());
	const close = vi.fn(async () => {});
	let reads = 0;
	vi.spyOn(env, "openDirReader").mockResolvedValue({
		ok: true,
		value: { close, next: async () => ({ ok: true, value: { entries: [], done: reads++ > 0 } }) },
	});
	await expect(searchFiles(env, root, 1, "name", BACKGROUND_CONTEXT, { resolvePath: (path) => path })).rejects.toThrow(
		/did not advance/,
	);
	expect(close).toHaveBeenCalledOnce();
});

it("charges nested listings to one search budget and closes each reader at the limit", async () => {
	const root = directory();
	const env = new NodeExecutionEnv({ cwd: root });
	onTestFinished(() => env.cleanup());
	const close = vi.fn(async () => {});
	const entry = (path: string, name: string, kind: FileInfo["kind"]): FileInfo => ({
		path: join(path, name),
		name,
		kind,
		size: 1,
		mtimeMs: 0,
	});
	let offset = 0;
	vi.spyOn(env, "openDirReader").mockImplementation(async (path) => ({
		ok: true,
		value: {
			close,
			next: async (max) => {
				const entries =
					path === root
						? [entry(root, "sub", "directory"), entry(root, "later", "file")]
						: Array.from({ length: max }, () => entry(path, String(++offset), "file"));
				return { ok: true, value: { entries, done: path === root || offset >= 5500 } };
			},
		},
	}));
	const result = await searchFiles(env, root, 20, "later", BACKGROUND_CONTEXT, { resolvePath: (path) => path });
	expect(result.details).toEqual({ count: 0, partial: true });
	expect(close).toHaveBeenCalledTimes(2);
	expect(offset).toBeLessThanOrEqual(5120);
});
