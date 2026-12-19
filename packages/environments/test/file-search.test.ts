import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@tome/core/context";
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
