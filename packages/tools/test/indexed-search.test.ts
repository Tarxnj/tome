import { mkdirSync, symlinkSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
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

it.each([true, false])("respects path case policy %s with or without per-file checks", async (caseSensitivePaths) => {
	const root = directory();
	mkdirSync(join(root, ".git"));
	writeFileSync(join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
	writeFileSync(join(root, ".gitignore"), "*.HTML\n");
	writeFileSync(join(root, "index.html"), "page");
	const env = new NodeExecutionEnv({ cwd: root, caseSensitivePaths });
	onTestFinished(() => env.cleanup());
	for (const policy of [{}, { resolvePath: (path: string) => path }]) {
		const files = await searchFiles(env, root, 10, /page/, BACKGROUND_CONTEXT, policy);
		expect(files.details.count).toBe(caseSensitivePaths ? 1 : 0);
		expect(files.details.partial).toBe(false);
	}
});

it("keeps ignore rules when the host checks each result, including a scoped search below the root", async () => {
	const root = directory();
	const folder = join(root, "src");
	mkdirSync(join(root, ".git", "info"), { recursive: true });
	mkdirSync(join(folder, "generated"), { recursive: true });
	writeFileSync(join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
	writeFileSync(join(root, ".git", "info", "exclude"), "*.tmp\n");
	writeFileSync(join(root, ".gitignore"), "/src/generated/\n*.log\n");
	writeFileSync(join(folder, ".gitignore"), "skip*\n!keep.log\n");
	for (const name of ["generated/secret.ts", "skip.ts", "keep.log", "large.log", "dev.tmp", "book.ts"])
		writeFileSync(join(folder, name), "found");
	const env = new NodeExecutionEnv({ cwd: root });
	onTestFinished(() => env.cleanup());
	const seen = new Set<string>();
	const policy = {
		resolvePath(path: string) {
			seen.add(path);
			return path;
		},
	};
	const read = vi.spyOn(env, "readTextFile");
	for (const dir of [root, folder]) {
		const paths = await searchFiles(env, dir, 10, "*.ts", BACKGROUND_CONTEXT, policy);
		expect(paths.output[0]?.text).toBe("src/book.ts");
		const grep = await searchFiles(env, dir, 10, /found/, BACKGROUND_CONTEXT, policy);
		expect(grep.output[0]?.text.split("\n").sort()).toEqual(["src/book.ts:1: found", "src/keep.log:1: found"]);
		expect(grep.details.partial).toBe(false);
	}
	expect(read.mock.calls.every(([file]) => seen.has(file))).toBe(true);
	expect(read.mock.calls.map(([file]) => file)).not.toContain(join(folder, "large.log"));
	expect(seen.has(join(folder, "generated", "secret.ts"))).toBe(false);
	expect(
		(await searchFiles(env, join(folder, "large.log"), 1, /found/, BACKGROUND_CONTEXT, policy)).details.count,
	).toBe(1);
});

it("applies ignore rules to the resolved filename and reads a mapped file only once", async () => {
	const cwd = directory();
	const root = directory();
	const env = new NodeExecutionEnv({ cwd });
	onTestFinished(() => env.cleanup());
	const visible = join(root, "report.txt");
	const hidden = join(root, "private.txt");
	writeFileSync(visible, "found");
	writeFileSync(hidden, "found");
	writeFileSync(join(root, ".gitignore"), "private.txt");
	mkdirSync(join(root, "nested", ".gitignore"), { recursive: true });
	const redirects = new Map<string, string>([
		["other", visible],
		["alias", hidden],
	]);
	if (process.platform !== "win32") {
		const link = join(root, "shortcut.txt");
		symlinkSync(visible, link);
		redirects.set("redirect", link);
	}
	for (const name of redirects.keys()) writeFileSync(join(root, name), "alias");
	const resolvePath = (path: string) => redirects.get(path.slice(root.length + 1)) ?? path;
	const search = await searchFiles(env, root, 10, "*.txt", BACKGROUND_CONTEXT, { resolvePath });
	expect(search.details).toEqual({ count: 1, partial: false });
	expect(search.output[0]?.text).toContain("report.txt");
	redirects.set("other", join(cwd, "report.txt"));
	writeFileSync(join(cwd, "report.txt"), "also found");
	const moved = await searchFiles(env, root, 10, /found/, BACKGROUND_CONTEXT, { resolvePath });
	expect(moved.details).toEqual({ count: 1, partial: true });
	expect(moved.output[0]?.text).not.toContain("also found");
});

it("honors local exclusions without following a worktree pointer outside the checked folder", async () => {
	const root = directory();
	const project = join(root, "project");
	mkdirSync(project);
	const file = join(project, ".git");
	writeFileSync(file, "gitdir: ../private\n");
	writeFileSync(join(project, ".gitignore"), "skip.txt\n");
	for (const name of ["index.txt", "skip.txt"]) writeFileSync(join(project, name), "match");
	const env = new NodeExecutionEnv({ cwd: project });
	onTestFinished(() => env.cleanup());
	const checked: string[] = [];
	const result = await searchFiles(env, project, 10, "*.txt", BACKGROUND_CONTEXT, {
		resolvePath(path) {
			checked.push(path);
			return path;
		},
	});
	expect(result.details).toEqual({ count: 1, partial: false });
	expect(result.output[0]?.text).toBe("index.txt");
	expect(checked.every((path) => path.startsWith(project))).toBe(true);
});

it("reports a clipped text search only after finding an extra matching line", async () => {
	const root = directory();
	const env = new NodeExecutionEnv({ cwd: root });
	onTestFinished(() => env.cleanup());
	for (const name of ["a", "b", "c"]) writeFileSync(join(root, name), name === "a" ? "green" : "blue");
	const search = () => searchFiles(env, root, 1, /green/, BACKGROUND_CONTEXT, {}, { contextLines: 1 });
	expect((await search()).details).toEqual({ count: 1, partial: false });
	writeFileSync(join(root, "b"), "no\ngreen");
	const clipped = await search();
	expect(clipped.details).toEqual({ count: 1, partial: true });
	expect(clipped.output[0]?.text).not.toContain("b-");
});

it("skips unreadable project ignore rules and never follows a redirected rule file", async () => {
	const root = directory();
	const env = new NodeExecutionEnv({ cwd: root });
	onTestFinished(() => env.cleanup());
	const file = join(root, ".gitignore");
	writeFileSync(file, "*.log");
	writeFileSync(join(root, "report.txt"), "saved");
	const read = vi.spyOn(env, "readTextFile");
	const check = (policy: (path: string) => string) =>
		searchFiles(env, root, 10, "*.txt", BACKGROUND_CONTEXT, { resolvePath: policy });
	const denied = await check((path) => {
		if (path === file) throw new Error("Denied");
		return path;
	});
	expect(denied.details).toEqual({ count: 1, partial: true });
	expect(denied.output[0]?.text).toContain("report.txt");
	const redirected = await check((path) => (path === file ? join(root, "report.txt") : path));
	expect(redirected.details.count).toBe(1);
	expect(read).not.toHaveBeenCalled();
	writeFileSync(file, "*".repeat(1024 * 1024 + 1));
	expect((await check((path) => path)).details.partial).toBe(true);
	expect(read).not.toHaveBeenCalled();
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
