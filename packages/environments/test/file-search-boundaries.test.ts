import { mkdir, mkdtemp, rm, writeFile, opendir, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as context } from "@tome/spine/context";
import { afterEach, expect, it, vi } from "vitest";
import { getOrThrow } from "../src/execution-env.ts";
import { NodeExecutionEnv } from "../src/node/index.ts";
vi.mock("node:fs/promises", async (original) => {
	const fs = await original<typeof import("node:fs/promises")>();
	return { ...fs, opendir: vi.fn(fs.opendir), readdir: vi.fn(fs.readdir) };
});

const roots: string[] = [];
afterEach(async () => {
	vi.restoreAllMocks();
	await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
async function setup() {
	const root = await mkdtemp(join(tmpdir(), "search-paths-"));
	roots.push(root);
	await mkdir(join(root, "a"));
	await writeFile(join(root, "a", "note"), "");
	return { root, env: new NodeExecutionEnv({ cwd: root }) };
}
it.each([
	["directory disappeared", Object.assign(new Error(), { code: "ENOENT" }), true],
	["plain error", new Error("unexpected"), false],
	["unknown code", Object.assign(new Error(), { code: "EIO" }), false],
	["numeric code", Object.assign(new Error(), { code: 4 }), false],
	["untyped failure", Object.create(null), false],
] as const)("reports errors while walking a child directory: %s", async (_, failure, skippable) => {
	const { env } = await setup();
	const fs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
	vi.mocked(opendir).mockImplementationOnce(fs.opendir).mockRejectedValueOnce(failure);
	const search = getOrThrow(await env.openFileSearch(".", { gitignore: false }, context));
	try {
		await expect
			.poll(async () => {
				const result = await search.query("", undefined, context);
				if (!result.ok) return result.error.code;
				return result.value.complete ? result.value.scanned : "pending";
			})
			.toEqual(skippable ? 1 : "unknown");
	} finally {
		await search.close(context);
	}
});
it("closes an in-flight directory search while the directory is opening", async () => {
	const { env } = await setup();
	const fs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
	const opened = Promise.withResolvers<void>(),
		resume = Promise.withResolvers<void>();
	vi.mocked(opendir).mockImplementationOnce(async (name, opts) => {
		const handle = await fs.opendir(name, opts);
		opened.resolve();
		await resume.promise;
		return handle;
	});
	const search = getOrThrow(await env.openFileSearch(".", { gitignore: false }, context));
	await opened.promise;
	const closing = search.close(context);
	resume.resolve();
	await closing;
	expect(await search.query("", undefined, context)).toMatchObject({ ok: false, error: { code: "aborted" } });
});
it("orders filesystem results, skips special entries and checks deadlines past the first scan", async () => {
	const { root, env } = await setup();
	await writeFile(join(root, ".git"), "not a Git directory");
	await writeFile(join(root, "b"), "");
	const fs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
	const children = await fs.readdir(root, { withFileTypes: true });
	const a = children.find((item) => item.name === "a");
	if (!a) throw Error("Missing directory");
	const other = Object.create(a, { name: { value: "other" }, isDirectory: { value: () => false } });
	vi.mocked(readdir).mockResolvedValueOnce([other, a, ...children]);
	expect(getOrThrow(await env.listFiles(".", { hidden: false }, context)).entries.map((item) => item.path)).toEqual([
		"a",
		"a/note",
		"a",
		"a/note",
		"b",
	]);
	expect(getOrThrow(await env.listFiles(".", { maxEntries: 1, hidden: false }, context))).toEqual({
		entries: [{ path: "a", kind: "directory" }],
		truncated: true,
	});
	vi.spyOn(performance, "now").mockReturnValueOnce(0).mockReturnValueOnce(0).mockReturnValue(100);
	expect(getOrThrow(await env.listFiles(".", { timeoutMs: 99, gitignore: false }, context))).toEqual({
		entries: [],
		truncated: true,
	});
});
