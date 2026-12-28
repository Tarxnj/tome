import { startsWithBom, StreamDecoder } from "../src/text-decoder.ts";
import { mkdir, stat, chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context, withAbortSignal } from "@tome/spine/context";
import { expect, test, vi } from "vitest";
import { getOrThrow, NodeExecutionEnv, toError } from "../src/index.ts";

test("concurrent TextLineReader.readLine calls return ordered lines without corruption or duplication", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "tome-readlines-"));
	const env = new NodeExecutionEnv({ cwd });
	try {
		await writeFile(join(cwd, "lines.txt"), "one\ntwo\nthree\n");
		const reader = getOrThrow(await env.openTextLineReader("lines.txt", context));
		try {
			const results = await Promise.all([
				reader.readLine(context),
				reader.readLine(context),
				reader.readLine(context),
				reader.readLine(context),
			]);
			expect(results.map((r) => getOrThrow(r))).toEqual([
				{ text: "one", terminated: true },
				{ text: "two", terminated: true },
				{ text: "three", terminated: true },
				undefined,
			]);
		} finally {
			await reader.close(context);
		}
	} finally {
		await env.cleanup();
		await rm(cwd, { recursive: true, force: true });
	}
});

test("createTempDir and createTempFile reject path traversal in prefix and suffix", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "tome-temp-escape-"));
	const env = new NodeExecutionEnv({ cwd });
	try {
		expect(await env.createTempDir("", context)).toMatchObject({ ok: false, error: { code: "invalid" } });
		expect(await env.createTempDir("../escape-", context)).toMatchObject({ ok: false, error: { code: "invalid" } });
		expect(await env.createTempFile({ prefix: "../escape-" }, context)).toMatchObject({
			ok: false,
			error: { code: "invalid" },
		});
		expect(await env.createTempFile({ suffix: "/escape.txt" }, context)).toMatchObject({
			ok: false,
			error: { code: "invalid" },
		});
	} finally {
		await env.cleanup();
		await rm(cwd, { recursive: true, force: true });
	}
});

test("DirReader preserves buffered entries when next() is aborted before returning", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "tome-dir-abort-"));
	const env = new NodeExecutionEnv({ cwd });
	try {
		for (let i = 0; i < 8; i++) await writeFile(join(cwd, `file-${i}.txt`), String(i));
		const reader = getOrThrow(await env.openDirReader(".", context));
		try {
			const ac = new AbortController();
			const p = reader.next(8, withAbortSignal(ac.signal, context));
			ac.abort();
			const first = await p;
			const collected: string[] = [];
			if (first.ok) collected.push(...first.value.entries.map((e) => e.path));
			for (;;) {
				const page = getOrThrow(await reader.next(8, context));
				collected.push(...page.entries.map((e) => e.path));
				if (page.done) break;
			}
			expect(new Set(collected).size).toBe(8);
		} finally {
			await reader.close(context);
		}
	} finally {
		await env.cleanup();
		await rm(cwd, { recursive: true, force: true });
	}
});

test("toError handles unstringifiable objects, readTextLines rejects NaN maxLines, and flushFile succeeds on read-only POSIX files", async () => {
	const unserializable = Object.assign(Object.create(null), { id: 1n });
	expect(toError(unserializable).message).toBe("[unserializable thrown value]");
	expect(toError(undefined).message).toBe("undefined");

	const cwd = await mkdtemp(join(tmpdir(), "tome-env-carbon-"));
	const env = new NodeExecutionEnv({ cwd });
	try {
		await writeFile(join(cwd, "ro.txt"), "hello\n");
		expect(await env.readTextLines("ro.txt", { maxLines: Number.NaN }, context)).toMatchObject({
			ok: false,
			error: { code: "invalid" },
		});
		if (process.platform !== "win32") {
			await chmod(join(cwd, "ro.txt"), 0o444);
			expect(await env.flushFile("ro.txt", context)).toEqual({ ok: true, value: undefined });
			await chmod(join(cwd, "ro.txt"), 0o644);
		}
	} finally {
		await env.cleanup();
		await rm(cwd, { recursive: true, force: true });
	}
});

test("temporary file cleanup removes only the newly allocated directory", async () => {
	const base = await mkdtemp(join(tmpdir(), "tome-epoch-"));
	const env = new NodeExecutionEnv({ cwd: base });
	try {
		const allocate = vi.spyOn(env, "createTempDir");
		const unrelated = join(base, "unrelated");
		await mkdir(unrelated);
		allocate.mockResolvedValueOnce({ ok: true, value: `${base}/` });
		expect(await env.createTempFile(undefined, context)).toMatchObject({ ok: false, error: { code: "invalid" } });
		expect((await stat(unrelated)).isDirectory()).toBe(true);
		allocate.mockResolvedValueOnce({ ok: true, value: join(base, "missing") });
		expect(await env.createTempFile(undefined, context)).toMatchObject({ ok: false, error: { code: "not_found" } });
		const pending = await mkdtemp(join(base, "pending-"));
		allocate.mockImplementationOnce(async () => {
			await env.cleanup();
			return { ok: true, value: pending };
		});
		expect(await env.createTempFile(undefined, context)).toMatchObject({ ok: false, error: { code: "aborted" } });
		await expect(stat(pending)).rejects.toMatchObject({ code: "ENOENT" });
		expect((await stat(unrelated)).isDirectory()).toBe(true);
	} finally {
		await env.cleanup();
		await rm(base, { recursive: true, force: true });
	}
});

test("malformed file URLs are resolved as literal input without decoding path separators", async () => {
	const env = new NodeExecutionEnv({ cwd: process.cwd() });
	expect(await env.exists("file:///folder%2Ffile", context)).toMatchObject({ ok: true, value: false });
});

test("a byte order mark is stripped once even if split across chunks", () => {
	const decoder = new StreamDecoder();
	const bytes = new TextEncoder().encode("\uFEFFa\uFEFFb");
	expect(startsWithBom(bytes)).toBe(true);
	expect(startsWithBom(bytes.subarray(0, 2))).toBe(false);
	expect(decoder.decode(bytes.subarray(0, 1))).toBe("");
	expect(decoder.decode(bytes.subarray(1))).toBe("a\uFEFFb");
	expect(decoder.decode()).toBe("");
});
