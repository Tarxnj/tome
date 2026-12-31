import { createHash } from "node:crypto";
import { renameSync, type Dir, type Dirent } from "node:fs";
import { mkdtemp, readFile, readdir, realpath, rm, writeFile, type FileHandle } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { BACKGROUND_CONTEXT as context, withAbortSignal, type Context } from "@tome/kit/context";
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
import { backupOperation } from "../src/node/ssh-backup.ts";

const boundary = vi.hoisted(
	(): {
		refuse?: string;
		stagingError?: Error;
		file?: (handle: FileHandle) => void;
		directory?: (dir: Dir) => void;
		stat?: (path: string) => void;
	} => ({}),
);
vi.mock("node:fs/promises", async (original) => {
	const fs = await original<typeof import("node:fs/promises")>();
	return {
		...fs,
		async rm(...args: Parameters<typeof fs.rm>) {
			if (args[0] === boundary.refuse) throw new Error("busy");
			return fs.rm(...args);
		},
		async open(...args: Parameters<typeof fs.open>) {
			if (args[1] === "wx" && boundary.stagingError) throw boundary.stagingError;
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
	delete boundary.stagingError;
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
test.each(["", "saved data grew"])(
	"discards a changed backup object and closes its handle after replacement with %j",
	async (replacement) => {
		const { cwd } = await fixture();
		const root = await realpath(cwd);
		let file: FileHandle | undefined;
		boundary.file = (handle) => {
			file = handle;
			const stat = handle.stat.bind(handle);
			vi.spyOn(handle, "stat").mockImplementationOnce(async () => {
				const initial = await stat();
				await writeFile(join(root, "data"), replacement);
				return initial;
			});
		};
		await expect(backupOperation(root, ["read", "data", 100], new AbortController().signal)).rejects.toThrow(
			/changed/,
		);
		expect(file?.fd).toBe(-1);
	},
);

test("reports a failed atomic publish and removes the staged copy", async () => {
	const { cwd, env } = await fixture();
	const path = "x".repeat(320);
	expect(await env.createFile(path, "text", context)).toMatchObject({ ok: false });
	expect(await readdir(cwd)).toEqual(["data"]);
});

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

test("cancelling a metadata read discards the result and leaves the reader usable", async () => {
	const { env } = await fixture();
	const controller = new AbortController();
	const reader = getOrThrow(await env.openBinaryReader("data", undefined, context));
	try {
		const result = reader.info(withAbortSignal(controller.signal, context));
		controller.abort();
		expect(await result).toMatchObject({ ok: false, error: { code: "aborted" } });
		expect(getOrThrow(await reader.info(context)).size).toBe("saved data".length);
	} finally {
		await reader.close(context);
	}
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

test("a temporary directory removal failure reports one warning and leaves other cleanup running", async () => {
	const env = new NodeExecutionEnv({ cwd: process.cwd() });
	const temp = getOrThrow(await env.createTempFile(undefined, context));
	const second = getOrThrow(await env.createTempFile(undefined, context));
	const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	try {
		boundary.refuse = dirname(temp);
		await env.cleanup();
		expect(warn).toHaveBeenCalledExactlyOnceWith("Could not remove a temporary workspace directory.");
		await expect(readFile(second)).rejects.toMatchObject({ code: "ENOENT" });
	} finally {
		delete boundary.refuse;
		warn.mockRestore();
		await rm(dirname(temp), { recursive: true, force: true });
		await rm(dirname(second), { recursive: true, force: true });
	}
});

test("cancelling while opening a replacement preserves the existing file", async () => {
	const { env, cwd } = await fixture();
	const controller = new AbortController();
	boundary.file = () => controller.abort();
	const result = await env.writeFile("data", "replacement", withAbortSignal(controller.signal, context));
	expect(result).toMatchObject({ ok: false, error: { code: "aborted" } });
	expect(await readFile(join(cwd, "data"), "utf8")).toBe("saved data");
});

test.each(["writeFile", "appendFile"] as const)(
	"%s finishes writing after cancellation once dispatched",
	async (operation) => {
		const { env, cwd } = await fixture();
		const controller = new AbortController();
		boundary.file = (file) => {
			const save = file.writeFile.bind(file);
			vi.spyOn(file, "writeFile").mockImplementation(async (...args) => {
				controller.abort();
				await save(...args);
			});
		};
		const result = await env[operation]("data", "✍", withAbortSignal(controller.signal, context));
		expect(await readFile(join(cwd, "data"), "utf8")).toBe(operation === "appendFile" ? "saved data✍" : "✍");
		expect(result).toEqual({ ok: true, value: undefined });
	},
);

test("cancelling while acquiring a truncate handle preserves the existing bytes", async () => {
	const { env, cwd } = await fixture();
	const controller = new AbortController();
	boundary.file = () => controller.abort();
	const result = await env.truncateFile("data", 1, withAbortSignal(controller.signal, context));
	expect(result).toMatchObject({ ok: false, error: { code: "aborted" } });
	expect(await readFile(join(cwd, "data"), "utf8")).toBe("saved data");
});

test("a failed replacement before the first byte leaves the original intact", async () => {
	const { env, cwd } = await fixture();
	boundary.file = (file) => vi.spyOn(file, "writeFile").mockRejectedValue(new Error("Storage full"));
	expect(await env.writeFile("data", "new", context)).toMatchObject({ ok: false, error: { message: "Storage full" } });
	expect(await readFile(join(cwd, "data"), "utf8")).toBe("saved data");
});

test("cancellation during the last entry of a full directory page leaves the page available for retry", async () => {
	const { env } = await fixture();
	const controller = new AbortController();
	boundary.stat = () => controller.abort();
	const reader = getOrThrow(await env.openDirReader(".", context));
	try {
		expect
			.soft(await reader.next(1, withAbortSignal(controller.signal, context)))
			.toMatchObject({ ok: false, error: { code: "aborted" } });
		expect(getOrThrow(await reader.next(1, context)).entries.map((item) => item.name)).toEqual(["data"]);
	} finally {
		await reader.close(context);
	}
});

test.each(["writeFile", "appendFile"] as const)(
	"%s leaves no empty placeholder when cancelled during creation",
	async (operation) => {
		const { env, cwd } = await fixture();
		const controller = new AbortController();
		boundary.file = () => controller.abort();
		const file = "folder/new-data";
		const result = await env[operation](file, "first entry", withAbortSignal(controller.signal, context));
		expect.soft(await readFile(join(cwd, file), "utf8")).toBe("first entry");
		expect(result).toEqual({ ok: true, value: undefined });
	},
);

test("a byte reader reports unrecognized metadata after it opens", async () => {
	const { env } = await fixture();
	let opened: FileHandle | undefined;
	boundary.file = (handle) => {
		opened = handle;
	};
	const result = await env.openBinaryReader("data", undefined, context);
	const stream = getOrUndefined(result);
	if (!stream || !opened) throw Error("Expected a binary reader");
	try {
		const stats = await opened.stat();
		vi.spyOn(stats, "isFile").mockReturnValue(false);
		vi.spyOn(opened, "stat").mockResolvedValueOnce(stats);
		expect(await stream.info(context)).toMatchObject({ ok: false, error: { code: "invalid" } });
	} finally {
		await stream.close(context);
	}
});

test
	.skipIf(process.platform === "win32")
	.each(["replace", "truncate", "edit", "delete", "busy", "full", "abort", "group"])(
	"leaves no staged copy after another file operation during a conditional save (%s)",
	async (scenario) => {
		const { cwd, env } = await fixture();
		const path = join(cwd, "data");
		const reader = getOrThrow(await env.openBinaryReader(path, { noFollow: true }, context));
		const { replaceRevision: revision } = getOrThrow(await reader.info(context));
		await reader.close(context);
		if (!revision) throw Error("No revision");
		const expected = { revision, sha256: createHash("sha256").update("saved data").digest("hex") };
		expect(await env.replaceFile(cwd, expected, "new", context)).toMatchObject({
			ok: false,
			error: { code: "invalid" },
		});
		const handles: FileHandle[] = [];
		const controller = new AbortController();
		const replacement = join(cwd, "winner");
		if (scenario === "replace") await writeFile(replacement, "other writer");
		boundary.file = (input) => {
			handles.push(input);
			if (scenario === "replace") renameSync(replacement, path);
			if (scenario === "truncate") {
				const stat = input.stat.bind(input);
				vi.spyOn(input, "stat").mockImplementationOnce(async () => {
					const before = await stat();
					await input.truncate(0);
					return before;
				});
			}
			if (scenario === "full" || scenario === "busy")
				boundary.stagingError = Object.assign(new Error("staging"), {
					code: scenario === "full" ? "ENOSPC" : "EEXIST",
				});
			boundary.file = (output) => {
				handles.push(output);
				if (scenario === "group") {
					const stat = output.stat.bind(output);
					vi.spyOn(output, "stat").mockImplementationOnce(async () => {
						const info = await stat();
						return Object.assign(info, { gid: info.gid + 1 });
					});
					vi.spyOn(output, "chown").mockRejectedValueOnce(new Error("Cannot restore group"));
				}
				const sync = output.sync.bind(output);
				vi.spyOn(output, "sync").mockImplementationOnce(async () => {
					await sync();
					if (scenario === "edit") await writeFile(path, "other writer");
					if (scenario === "delete") await rm(path);
					if (scenario === "abort") controller.abort();
				});
			};
		};
		const saved = await env.replaceFile(path, expected, "new", withAbortSignal(controller.signal, context));
		if (scenario === "full" || scenario === "abort" || scenario === "group") expect(saved.ok).toBe(false);
		else expect(getOrThrow(saved)).toBe(false);
		expect(handles.map((handle) => handle.fd)).toEqual(
			["edit", "delete", "abort", "group"].includes(scenario) ? [-1, -1] : [-1],
		);
		expect(await readdir(cwd)).toEqual(scenario === "delete" ? [] : ["data"]);
		if (scenario !== "delete")
			expect(await readFile(path, "utf8")).toBe(
				scenario === "truncate"
					? ""
					: scenario === "edit" || scenario === "replace"
						? "other writer"
						: "saved data",
			);
	},
);

test("keeps Windows file replacement unsupported while allowing a backup to be removed", async () => {
	const { cwd, env } = await fixture();
	const root = await realpath(cwd);
	const platform = Object.getOwnPropertyDescriptor(process, "platform");
	if (!platform) throw Error("Missing platform");
	try {
		Object.defineProperty(process, "platform", { value: "win32" });
		expect(await env.replaceFile("data", { revision: "", sha256: "" }, "new", context)).toMatchObject({
			ok: false,
			error: { code: "not_supported" },
		});
		expect(await backupOperation(root, ["remove", "data"], new AbortController().signal)).toBe(true);
	} finally {
		Object.defineProperty(process, "platform", platform);
	}
	expect(await readdir(cwd)).toEqual([]);
});
