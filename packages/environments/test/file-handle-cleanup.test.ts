import type { Dir, Dirent } from "node:fs";
import { mkdtemp, readFile, rm, writeFile, type FileHandle } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context, withAbortSignal, type Context } from "@tome/core/context";
import { afterEach, expect, test, vi } from "vitest";
import {
	getOrThrow,
	getOrUndefined,
	type BinaryReader,
	type DirReader,
	type FileError,
	type Result,
	type TextLineReader,
} from "../src/execution-env.ts";
import { NodeExecutionEnv } from "../src/node/index.ts";

const boundary = vi.hoisted(
	(): {
		file?: (handle: FileHandle) => void;
		directory?: (dir: Dir) => void;
		stat?: (path: string) => void;
	} => ({}),
);
vi.mock("node:fs/promises", async (original) => {
	const fs = await original<typeof import("node:fs/promises")>();
	return {
		...fs,
		async open(...args: Parameters<typeof fs.open>) {
			const handle = await fs.open(...args);
			const action = boundary.file;
			delete boundary.file;
			action?.(handle);
			return handle;
		},
		async opendir(...args: Parameters<typeof fs.opendir>) {
			const dir = await fs.opendir(...args);
			const action = boundary.directory;
			delete boundary.directory;
			action?.(dir);
			return dir;
		},
		async lstat(...args: Parameters<typeof fs.lstat>) {
			boundary.stat?.(String(args[0]));
			return fs.lstat(...args);
		},
	};
});

const directories: string[] = [];
afterEach(async () => {
	delete boundary.file;
	delete boundary.directory;
	delete boundary.stat;
	vi.restoreAllMocks();
	for (const directory of directories.splice(0)) await rm(directory, { recursive: true, force: true });
});
async function fixture() {
	const cwd = await mkdtemp(join(tmpdir(), "tome-file-cleanup-"));
	directories.push(cwd);
	await writeFile(join(cwd, "data"), "saved data");
	return { cwd, env: new NodeExecutionEnv({ cwd }) };
}
function failingClose(resource: { close(): Promise<void> }) {
	const close = resource.close.bind(resource);
	return vi.spyOn(resource, "close").mockImplementation(async () => {
		await close();
		throw new Error("Close acknowledgement failed");
	});
}
const kinds = ["lines", "bytes", "directory"] as const;
type Kind = (typeof kinds)[number];
function reader(
	env: NodeExecutionEnv,
	kind: Kind,
	invocation: Context,
): Promise<Result<TextLineReader | BinaryReader | DirReader, FileError>> {
	if (kind === "lines") return env.openTextLineReader("data", invocation);
	if (kind === "bytes") return env.openBinaryReader("data", undefined, invocation);
	return env.openDirReader(".", invocation);
}

test.each(kinds)("a %s reader stays closed when its native close acknowledgement fails", async (kind) => {
	const { env } = await fixture();
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const closes: ReturnType<typeof failingClose>[] = [];
	boundary.file = boundary.directory = (resource: { close(): Promise<void> }) => {
		closes.push(failingClose(resource));
	};
	const value = getOrThrow(await reader(env, kind, context));
	await Promise.all([value.close(context), value.close(context)]);
	await value.close(context);
	expect(closes).toHaveLength(1);
	expect(closes[0]).toHaveBeenCalledOnce();
	expect(warning).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("file handle"));
	const result =
		"readLine" in value
			? await value.readLine(context)
			: "info" in value
				? await value.info(context)
				: await value.next(1, context);
	expect(result).toMatchObject({ ok: false, error: { code: "invalid", message: expect.stringContaining("closed") } });
});

test.each(kinds)("a %s reader cancelled during acquisition is released even when close rejects", async (kind) => {
	const { env } = await fixture(),
		abort = new AbortController();
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const closes: ReturnType<typeof failingClose>[] = [];
	boundary.file = boundary.directory = (resource: { close(): Promise<void> }) => {
		closes.push(failingClose(resource));
		abort.abort(new Error("Caller left during acquisition"));
	};
	expect(await reader(env, kind, withAbortSignal(abort.signal, context))).toMatchObject({
		ok: false,
		error: { code: "aborted" },
	});
	expect(closes).toHaveLength(1);
	expect(closes[0]).toHaveBeenCalledOnce();
	expect(warning).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("file handle"));
});

test("a failed binary-file inspection retains its error when cleanup also fails", async () => {
	const { env } = await fixture();
	const cause = Object.assign(new Error("File metadata unavailable"), { code: "EACCES" });
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	let opened: FileHandle | undefined;
	boundary.file = (handle) => {
		opened = handle;
		failingClose(handle);
		vi.spyOn(handle, "stat").mockRejectedValue(cause);
	};
	expect(await env.openBinaryReader("data", undefined, context)).toMatchObject({
		ok: false,
		error: { code: "permission_denied", cause },
	});
	expect(opened?.fd).toBe(-1);
	expect(warning).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("file handle"));
});

test.each(["flush", "truncate"] as const)(
	"a completed file %s retains its result when handle cleanup rejects",
	async (operation) => {
		const { env, cwd } = await fixture();
		const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
		const closes: ReturnType<typeof failingClose>[] = [];
		boundary.file = (handle) => closes.push(failingClose(handle));
		expect(
			operation === "flush" ? await env.flushFile("data", context) : await env.truncateFile("data", 5, context),
		).toEqual({ ok: true, value: undefined });
		expect(closes[0]).toHaveBeenCalledOnce();
		expect(warning).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("file handle"));
		expect(await readFile(join(cwd, "data"), "utf8")).toBe(operation === "flush" ? "saved data" : "saved");
	},
);

test.each(["disappeared", "denied"] as const)(
	"a paged directory read handles an entry that becomes %s before inspection",
	async (mode) => {
		const { env, cwd } = await fixture();
		if (mode === "disappeared")
			boundary.directory = (dir) => {
				const read: () => Promise<Dirent | null> = dir.read.bind(dir);
				vi.spyOn(dir, "read").mockImplementation(async () => {
					const entry = await read();
					if (entry?.name === "data") await rm(join(cwd, "data"));
					return entry;
				});
			};
		else
			boundary.stat = (path) => {
				if (path === join(cwd, "data")) throw Object.assign(new Error("Entry is private"), { code: "EACCES" });
			};
		const listing = getOrThrow(await env.openDirReader(".", context));
		try {
			expect(await listing.next(10, context)).toMatchObject(
				mode === "disappeared"
					? { ok: true, value: { entries: [], done: true } }
					: { ok: false, error: { code: "permission_denied", path: join(cwd, "data") } },
			);
		} finally {
			await listing.close(context);
		}
	},
);

test.each(["cancel", "stat", "read"] as const)(
	"retrying a directory page after a transient %s preserves every entry once",
	async (phase) => {
		const { env, cwd } = await fixture();
		await writeFile(join(cwd, "notes"), "entry");
		const controller = new AbortController();
		boundary.directory = (dir) => {
			const read: () => Promise<Dirent | null> = dir.read.bind(dir);
			let calls = 0;
			vi.spyOn(dir, "read").mockImplementation(async () => {
				if (++calls !== 2) return read();
				if (phase === "read") throw new Error("directory temporarily unavailable");
				if (phase === "cancel") controller.abort();
				return read();
			});
		};
		const listing = getOrThrow(await env.openDirReader(".", context));
		let inspections = 0;
		if (phase === "stat")
			boundary.stat = () => {
				if (++inspections === 2) throw Object.assign(new Error("File unavailable"), { code: "EACCES" });
			};
		try {
			const failed = await listing.next(5, withAbortSignal(controller.signal, context));
			expect(failed).toMatchObject({
				ok: false,
				error: { code: phase === "cancel" ? "aborted" : phase === "stat" ? "permission_denied" : "unknown" },
			});
			const first = getOrThrow(await listing.next(1, context));
			const last = getOrThrow(await listing.next(5, context));
			expect([...first.entries, ...last.entries].map((entry) => entry.name).sort()).toEqual(["data", "notes"]);
			expect(last.done).toBe(true);
		} finally {
			await listing.close(context);
		}
	},
);

test("surfaces a root ignore file error instead of publishing an empty search", async () => {
	const { cwd, env } = await fixture();
	boundary.stat = (path) => {
		if (path === join(cwd, ".gitignore"))
			throw Object.assign(new Error("Ignore rules unavailable"), { code: "EACCES" });
	};
	const search = getOrThrow(await env.openFileSearch(".", {}, context));
	try {
		await expect
			.poll(() => search.query("data", undefined, context))
			.toMatchObject({ ok: false, error: { code: "permission_denied" } });
		const result = await search.query("", undefined, context);
		expect(getOrUndefined(result)).toBeUndefined();
		expect(() => getOrThrow(result)).toThrow("Ignore rules unavailable");
	} finally {
		await search.close(context);
	}
});
