import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRuntime, ToolResultEntry } from "@tome/agent";
import { fauxAssistantMessage, fauxToolCall, getCurrentTools } from "@tome/ai";
import { ok, type FileInfo, type DirReader, NodeExecutionEnv } from "@tome/environments";
import { expect, it, onTestFinished, vi } from "vitest";
import {
	createFindTool,
	createLsTool,
	createGrepTool,
	createReadOnlyTools,
	ReadOnlyTools,
	type FileToolOptions,
} from "../src/index.ts";
import { resultText, scriptedProvider } from "./fixtures/tool-run.ts";

async function inspector(options?: FileToolOptions) {
	const cwd = await mkdtemp(join(tmpdir(), "tome-inspect-"));
	const env = new NodeExecutionEnv({ cwd });
	const { models, scripted, selected } = scriptedProvider();
	const runtime = createRuntime({ models, env, extensions: [options ? createReadOnlyTools(options) : ReadOnlyTools] });
	onTestFinished(async () => {
		await runtime.close();
		await env.cleanup();
		await rm(cwd, { recursive: true, force: true });
	});
	await mkdir(join(cwd, "chapters"));
	await writeFile(join(cwd, "chapters", "Part.MD"), "one\nBlue leaf\nthree");
	await writeFile(join(cwd, "private.txt"), "secret word");
	async function run(...calls: ReturnType<typeof fauxToolCall>[]) {
		const visible: string[] = [];
		scripted.setResponses([
			(ctx) => {
				visible.push(
					...getCurrentTools(ctx.messages)
						.map((t) => t.name)
						.sort(),
				);
				return fauxAssistantMessage(calls, { stopReason: "toolUse" });
			},
			fauxAssistantMessage("Done"),
		]);
		const conversation = await runtime.createConversation({
			agent: { model: selected, toolExecution: "sequential" },
		});
		expect((await conversation.prompt("Review the book")).submission.status).toBe("done");
		expect(visible).toEqual(["find", "grep", "ls", "read"]);
		return (await conversation.entries({}, 50)).items.filter(ToolResultEntry.is).map(resultText);
	}
	return { cwd, env, run };
}
it("gives an embedded agent a complete inspection pass without shell or file mutations", async () => {
	const { run, cwd } = await inspector();
	const [directory, files, text, read, denied] = await run(
		fauxToolCall("ls", {}),
		fauxToolCall("find", { query: "chapters/*.md" }),
		fauxToolCall("grep", { pattern: "b.ue", path: "chapters" }),
		fauxToolCall("read", { path: "chapters/Part.MD", offset: 2, limit: 1 }),
		fauxToolCall("write", { path: "private.txt", content: "changed" }),
	);
	expect(directory).toContain("chapters/");
	expect(files).toBe("chapters/Part.MD");
	expect(text).toBe("chapters/Part.MD:2: Blue leaf");
	expect(read).toContain("Blue leaf");
	expect(denied).toMatch(/write/i);
	expect(await readFile(join(cwd, "private.txt"), "utf8")).toBe("secret word");
});
it("checks each discovered path and direct reads under the same host policy", async () => {
	const { run } = await inspector({
		resolvePath: (path) => {
			if (path.endsWith("private.txt")) throw Error("File is not shared");
			return path;
		},
	});
	const [directory, files, text, read, grep] = await run(
		fauxToolCall("ls", {}),
		fauxToolCall("find", { query: "private" }),
		fauxToolCall("grep", { pattern: "word|Blue" }),
		fauxToolCall("read", { path: "private.txt" }),
		fauxToolCall("grep", { pattern: "word", path: "private.txt" }),
	);
	expect(directory).toContain("chapters/");
	expect(directory).not.toContain("private.txt");
	expect(files).toContain("Search incomplete");
	expect(files).not.toContain("private.txt");
	expect(text).toContain("Blue leaf");
	expect(text).not.toContain("secret");
	expect(read).toContain("File is not shared");
	expect(grep).toContain("File is not shared");
});

it("searches literal text, filters paths and returns context without counting it against the match limit", async () => {
	const { cwd, run } = await inspector();
	await writeFile(join(cwd, "chapters", "first.txt"), "Version 1.2\ncontinued\nVersion 1x2\nVersion 1.2");
	await writeFile(join(cwd, "chapters", "second.md"), "Version 1.2");
	const [hit, exact, expression, literal] = await run(
		fauxToolCall("grep", { pattern: "1.2", literal: true, glob: "chapters/*.txt", contextLines: 1, maxResults: 1 }),
		fauxToolCall("grep", { pattern: "version", caseSensitive: true, path: "chapters/first.txt" }),
		fauxToolCall("grep", { pattern: "(?:Blue)+", glob: "*.md" }),
		fauxToolCall("grep", { pattern: "1.2", literal: true, path: "chapters/first.txt" }),
	);
	expect(hit).toContain("chapters/first.txt:1: Version 1.2");
	expect(hit).toContain("chapters/first.txt-2- continued");
	expect(hit).not.toContain("1x2");
	expect(hit).not.toContain("second.md");
	expect(hit).toContain("Search incomplete");
	expect(exact).toBe("No matches.");
	expect(expression).toBe("chapters/Part.MD:2: Blue leaf");
	expect(literal).toBe("chapters/first.txt:1: Version 1.2\nchapters/first.txt:4: Version 1.2");
});

// A paged reader makes the traversal budgets testable without creating thousands of files on disk.
function listing(env: NodeExecutionEnv, count: number, kind: FileInfo["kind"] = "file") {
	const close = vi.fn(async () => {});
	const open = vi.spyOn(env, "openDirReader").mockImplementation(async (dir) => {
		let index = 0;
		const reader: DirReader = {
			async next(limit) {
				const entries = Array.from({ length: Math.min(limit, count - index) }, () => {
					const name = `entry-${String(++index).padStart(4, "0")}.md`;
					return { name, path: join(dir, name), kind, mtimeMs: 1, size: 5 };
				});
				return ok({ entries, done: index === count });
			},
			close,
		};
		return ok(reader);
	});
	onTestFinished(() => {
		open.mockRestore();
	});
	return close;
}

it("counts denied entries toward the directory listing budget", async () => {
	let seen = 0;
	const { run, env } = await inspector({
		resolvePath: (path) => {
			if (path.endsWith(".md") && ++seen <= 5000) throw new Error("Unavailable");
			return path;
		},
	});
	const closed = listing(env, 5100);
	const [result] = await run(fauxToolCall("ls", {}));
	expect(seen).toBe(5000);
	expect(result).toContain("Listing incomplete");
	expect(result).not.toContain("entry-");
	expect(closed).toHaveBeenCalledOnce();
});

it("truncates a listing independently of searches through the same pages", async () => {
	const { run, env } = await inspector({ resolvePath: (path) => path });
	const closed = listing(env, 5100);
	const [items, paths, unique] = await run(
		fauxToolCall("ls", {}),
		fauxToolCall("find", { query: "entry-500" }),
		fauxToolCall("find", { query: "entry-0001", maxResults: 1 }),
	);
	expect(items).toContain("entry-0200.md\nListing incomplete");
	expect(items).not.toContain("entry-0201");
	expect(paths).toContain("entry-5000.md\nSearch incomplete");
	expect(paths).not.toContain("entry-5001");
	expect(unique).toContain("entry-0001.md");
	expect(closed).toHaveBeenCalledTimes(3);
});

it("does not mark a complete name search as partial just because unrelated paths follow the last match", async () => {
	const { env, run } = await inspector({ resolvePath: (path) => path });
	listing(env, 10);
	const [only] = await run(fauxToolCall("find", { query: "entry-0001", maxResults: 1 }));
	expect(only).toBe("entry-0001.md");
});

it("bounds directory traversal even when every path is a skipped link", async () => {
	const { env, run } = await inspector({ resolvePath: (path) => path });
	const closed = listing(env, 5100, "symlink");
	const [result] = await run(fauxToolCall("find", { query: "entry" }));
	expect(result).toContain("No files matched.\nSearch incomplete");
	expect(closed).toHaveBeenCalledOnce();
});

it("limits the number of text reads even when a filtered tree has no matches", async () => {
	const { env, run } = await inspector({ resolvePath: (path) => path });
	const closed = listing(env, 1200);
	const reads = vi.spyOn(env, "readTextFile").mockResolvedValue({ ok: true, value: "empty" });
	const [result] = await run(fauxToolCall("grep", { pattern: "violet" }));
	expect(result).toContain("No matches.\nSearch incomplete");
	expect(reads).toHaveBeenCalledTimes(1000);
	expect(closed).toHaveBeenCalledOnce();
});

it("keeps searching after nested directory failures and reports a root failure directly", async () => {
	const { cwd, env, run } = await inspector({ resolvePath: (path) => path });
	const dir = join(cwd, "shelf");
	await mkdir(join(cwd, "empty"));
	await mkdir(join(dir, ...Array<string>(9).fill("deeper")), { recursive: true });
	await writeFile(join(cwd, "mark.txt"), "bracket[");
	const open = env.openDirReader.bind(env);
	vi.spyOn(env, "openDirReader").mockImplementation(async (path, ctx) => {
		if (path.endsWith("chapters")) throw new Error("Directory offline.");
		return open(path, ctx);
	});
	const [root, nested, deep, literal, empty] = await run(
		fauxToolCall("find", { path: "chapters", query: "part" }),
		fauxToolCall("find", { query: "mark.txt" }),
		fauxToolCall("find", { path: "shelf", query: "deeper" }),
		fauxToolCall("grep", { path: "mark.txt", pattern: "[" }),
		fauxToolCall("ls", { path: "empty" }),
	);
	expect(root).toContain("Directory offline.");
	expect(nested).toContain("mark.txt\nSearch incomplete");
	expect(deep).toContain("Search incomplete");
	expect(literal).toContain("mark.txt:1: bracket[");
	expect(empty).toBe("(empty directory)");
});

it("uses the remote path format and skips links in bulk responses", async () => {
	const { env, run } = await inspector();
	const root = "C:\\books";
	vi.spyOn(env, "fileInfo").mockResolvedValue({
		ok: true,
		value: { kind: "directory", name: "books", path: root, size: 0, mtimeMs: 1 },
	});
	vi.spyOn(env, "absolutePath").mockResolvedValue({ ok: true, value: root });
	vi.spyOn(env, "listFiles").mockResolvedValue({
		ok: true,
		value: {
			entries: [
				{ path: "docs\\work.md", kind: "file" },
				{ path: "docs\\link.md", kind: "symlink" },
			],
			truncated: false,
		},
	});
	const [matches] = await run(fauxToolCall("find", { query: "docs/*.md" }));
	expect(matches).toBe("docs/work.md");
});

it("supports individual search tools with default options", () => {
	expect([createFindTool(), createLsTool(), createGrepTool()].map((tool) => tool.name)).toEqual([
		"find",
		"ls",
		"grep",
	]);
});

it("walks when the environment has no bulk listing and fails clearly for a root link", async () => {
	const { env, run } = await inspector();
	Object.defineProperty(env, "listFiles", { value: undefined });
	const [nested] = await run(fauxToolCall("find", { query: "*.md" }));
	expect(nested).toBe("chapters/Part.MD");
	const check = vi.spyOn(env, "fileInfo");
	check.mockResolvedValueOnce({
		ok: true,
		value: { kind: "symlink", name: "alias", path: "/alias", size: 1, mtimeMs: 1 },
	});
	const [link] = await run(fauxToolCall("find", { query: "*.md", path: "alias" }));
	expect(link).toContain("regular file or directory");
});
