import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context, withAbortSignal } from "@tome/spine/context";
import { expect, it } from "vitest";
import { getOrThrow } from "../src/execution-env.ts";
import { NodeExecutionEnv } from "../src/node/index.ts";

it("completes paths with ignore rules, deferred directories and match offsets", async () => {
	const root = await mkdtemp(join(tmpdir(), "tome-search-"));
	try {
		await mkdir(join(root, "src"));
		await mkdir(join(root, "vendor"));
		await writeFile(join(root, ".gitignore"), "*.log\n");
		await writeFile(join(root, "trace.log"), "");
		await writeFile(join(root, "src", "index.ts"), "");
		await writeFile(join(root, "vendor", "index.ts"), "");
		const env = new NodeExecutionEnv({ cwd: root });
		expect(await env.openFileSearch(".", { maxEntries: 0 }, context)).toMatchObject({
			ok: false,
			error: { code: "invalid" },
		});
		const search = getOrThrow(await env.openFileSearch(".", { defer: ["vendor"] }, context));
		const read = async (q: string) => getOrThrow(await search.query(q, { limit: 10 }, context));
		try {
			await expect.poll(async () => (await read("ix")).complete).toBe(true);
			expect((await read("ix")).matches).toEqual([{ path: "src/index.ts", dir: false, marks: [4, 8] }]);
			expect((await read("log")).matches).toEqual([]);
			await expect
				.poll(async () => (await read("vendor/i")).matches.map((m) => m.path))
				.toEqual(["vendor/index.ts"]);
			expect((await read("index")).matches.map((m) => m.path)).toEqual(["src/index.ts", "vendor/index.ts"]);
			expect((await read("index !vendor")).matches.map((m) => m.path)).toEqual(["src/index.ts"]);
			expect((await read("src/^index.ts$")).matches.map((m) => m.path)).toEqual(["src/index.ts"]);
			expect((await read("src/^index$")).matches).toEqual([]);
			expect(await search.query("ix", { limit: 0 }, context)).toMatchObject({
				ok: false,
				error: { code: "invalid" },
			});
		} finally {
			await search.close(context);
		}
		expect((await search.query("", undefined, context)).ok).toBe(false);
		const capped = getOrThrow(await env.openFileSearch(".", { maxEntries: 1 }, context));
		try {
			await expect.poll(async () => getOrThrow(await capped.query("", undefined, context)).truncated).toBe(true);
		} finally {
			await capped.close(context);
		}
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

it("reports original UTF-16 offsets when lowercasing expands a path character", async () => {
	const root = await mkdtemp(join(tmpdir(), "tome-search-case-"));
	try {
		await mkdir(join(root, "İ"));
		await writeFile(join(root, "İ", "İ🪐Z"), "");
		const env = new NodeExecutionEnv({ cwd: root });
		const search = getOrThrow(await env.openFileSearch(".", undefined, context));
		const read = async (text: string) => getOrThrow(await search.query(text, undefined, context));
		try {
			await expect.poll(async () => (await read("z")).complete).toBe(true);
			expect.soft((await read("🪐")).matches).toEqual([{ path: "İ/İ🪐Z", dir: false, marks: [3] }]);
			expect.soft((await read("z")).matches).toEqual([{ path: "İ/İ🪐Z", dir: false, marks: [5] }]);
			expect.soft((await read("İ/")).matches).toEqual([{ path: "İ/İ🪐Z", dir: false }]);
			expect.soft((await read("İ/^İ")).matches).toEqual([{ path: "İ/İ🪐Z", dir: false, marks: [2] }]);
			expect.soft((await read("İ/iz")).matches).toEqual([{ path: "İ/İ🪐Z", dir: false, marks: [2, 5] }]);
		} finally {
			await search.close(context);
		}
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

it("rejects an abandoned search and directory scan while the directory is opening", async () => {
	const root = await mkdtemp(join(tmpdir(), "tome-empty-cancel-"));
	try {
		const env = new NodeExecutionEnv({ cwd: root });
		const controller = new AbortController();
		const caller = withAbortSignal(controller.signal, context);
		const request = env.openFileSearch(".", undefined, caller);
		const listing = env.listDir(".", caller);
		controller.abort();
		const result = await request;
		if (result.ok) await result.value.close(context);
		expect.soft(result).toMatchObject({ ok: false, error: { code: "aborted" } });
		expect(await listing).toMatchObject({ ok: false, error: { code: "aborted" } });
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

it("ranks immediate names, ignores empty modifiers and expands deferred suffixes", async () => {
	const root = await mkdtemp(join(tmpdir(), "tome-complete-"));
	try {
		const env = new NodeExecutionEnv({ cwd: root });
		await mkdir(join(root, "out.cache"));
		await mkdir(join(root, ".gitignore"));
		for (const name of ["aa", "bb", "skip", "out.cache/a.txt"]) await writeFile(join(root, name), "");
		expect(await env.openFileSearch("aa", undefined, context)).toMatchObject({
			ok: false,
			error: { code: "not_directory" },
		});
		const search = getOrThrow(await env.openFileSearch(".", { exclude: ["skip"], defer: ["*.cache"] }, context));
		const query = async (q: string) => getOrThrow(await search.query(q, undefined, context));
		try {
			await expect.poll(async () => (await query("")).complete).toBe(true);
			expect((await query("")).matches.map((m) => m.path)).toEqual(["out.cache", ".gitignore", "aa", "bb"]);
			expect((await query("!cache !git ^")).matches).toEqual([
				{ path: "aa", dir: false },
				{ path: "bb", dir: false },
			]);
			expect((await query("txt")).matches).toEqual([]);
			await expect
				.poll(async () => (await query("out.cache/")).matches)
				.toEqual([{ path: "out.cache/a.txt", dir: false }]);
			expect((await query("cache")).matches.map((m) => m.path)).toEqual(["out.cache", "out.cache/a.txt"]);
			expect((await query("")).matches).toHaveLength(4);
		} finally {
			await search.close(context);
		}
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
