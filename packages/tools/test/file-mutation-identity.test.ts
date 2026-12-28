import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { FileError, NodeExecutionEnv, ok } from "@tome/environments";
import { BACKGROUND_CONTEXT as context } from "@tome/spine/context";
import { expect, test, vi } from "vitest";
import { createWriteTool } from "../src/coding/write.ts";
import { withFileMutationQueue } from "../src/coding/file-mutation-queue.ts";
import { scriptHost } from "./fixtures/script-host.ts";

test("serializes differently cased names of a missing file on a case-insensitive adapter", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "tome-mutation-case-"));
	const env = Object.assign(new NodeExecutionEnv({ cwd }), {
		pathCaseSensitive: async () => ok(false),
	});
	const api = { ...scriptHost().makeApi(), env, details: () => undefined };
	const ready = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const lookup = Promise.withResolvers<void>();
	const starts: string[] = [];
	const writeFile = env.writeFile.bind(env);
	vi.spyOn(env, "writeFile").mockImplementation(async (path, content, ctx) => {
		starts.push(String(content));
		if (content === "first") {
			ready.resolve();
			await release.promise;
		}
		return writeFile(join(cwd, path.slice(cwd.length + 1).toLowerCase()), content, ctx);
	});
	const canonical = env.canonicalPath.bind(env);
	const first = createWriteTool().execute({ path: "new.txt", content: "first" }, api, context);
	await ready.promise;
	vi.spyOn(env, "canonicalPath").mockImplementation(async (path, ctx) => {
		const result = await canonical(path, ctx);
		if (path === cwd) lookup.resolve();
		return result;
	});
	const second = createWriteTool().execute({ path: "NEW.txt", content: "second" }, api, context);
	try {
		await lookup.promise;
		await setImmediate();
		expect.soft(starts).toEqual(["first"]);
	} finally {
		release.resolve();
		await Promise.all([first, second]);
		vi.restoreAllMocks();
		await env.cleanup(context);
	}
	try {
		expect(starts).toEqual(["first", "second"]);
		expect(await readFile(join(cwd, "new.txt"), "utf8")).toBe("second");
	} finally {
		await rm(cwd, { recursive: true, force: true });
	}
});

test.each(["sensitive", "unspecified"])(
	"keeps case-distinct paths independent when case rules are %s",
	async (mode) => {
		const env = new NodeExecutionEnv({ cwd: process.cwd(), caseSensitivePaths: true });
		if (mode === "unspecified") Object.defineProperty(env, "pathCaseSensitive", { value: undefined });
		vi.spyOn(env, "canonicalPath").mockResolvedValue({
			ok: false,
			error: new FileError("not_supported", "Unavailable"),
		});
		const entered = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const first = withFileMutationQueue(
			env,
			"new.txt",
			async () => {
				entered.resolve();
				await release.promise;
			},
			context,
		);
		await entered.promise;
		const second = withFileMutationQueue(env, "NEW.txt", async (path) => path, context);
		try {
			expect(await Promise.race([second, setImmediate().then(() => "blocked")])).toBe(join(env.cwd, "NEW.txt"));
		} finally {
			release.resolve();
			await Promise.all([first, second]);
			vi.restoreAllMocks();
			await env.cleanup(context);
		}
	},
);

test("does not mutate a path when its case rules cannot be obtained", async () => {
	const failure = new FileError("permission_denied", "Cannot inspect path rules");
	const env = Object.assign(new NodeExecutionEnv({ cwd: process.cwd() }), {
		pathCaseSensitive: async () => ({ ok: false as const, error: failure }),
	});
	const mutate = vi.fn(async () => {});
	await expect(withFileMutationQueue(env, "missing.txt", mutate, context)).rejects.toBe(failure);
	expect(mutate).not.toHaveBeenCalled();
});
