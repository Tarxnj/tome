import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRuntime, ToolResultEntry } from "@tome/agent";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { BACKGROUND_CONTEXT as context, withAbortSignal } from "@tome/core/context";
import { ExecutionError, NodeExecutionEnv } from "@tome/environments";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { CodingTools, createEditTool, createWriteTool } from "../src/index.ts";
import { resultText, scriptedProvider } from "./fixtures/tool-run.ts";
import { applyEdits } from "../src/coding/edit-diff.ts";
import { withFileMutationQueue } from "../src/coding/file-mutation-queue.ts";
import { resolveReadToolPath } from "../src/coding/tool-paths.ts";
import { createReadTool } from "../src/coding/read.ts";
import { createBashTool } from "../src/coding/shell.ts";

describe("coding tool file operations", () => {
	it("never substitutes a different directory for a missing scoped path", async () => {
		const cwd = await mkdtemp(join(tmpdir(), "tome-scope-"));
		const env = new NodeExecutionEnv({ cwd });
		try {
			await mkdir(join(cwd, "types"));
			await writeFile(join(cwd, "types/global.d.ts"), "another package");
			expect(await resolveReadToolPath(env, "@types/global.d.ts", context)).toBe(join(cwd, "@types/global.d.ts"));
		} finally {
			await env.cleanup(context);
			await rm(cwd, { recursive: true, force: true });
		}
	});

	it("preserves file mutation mutual exclusion when a queued waiter aborts while the holder is still running", async () => {
		const cwd = await mkdtemp(join(tmpdir(), "tome-mutation-queue-"));
		const env = new NodeExecutionEnv({ cwd });
		try {
			const holderEntered = Promise.withResolvers<void>();
			const holderRelease = Promise.withResolvers<void>();
			let active = 0;
			let maxConcurrent = 0;

			const holder = withFileMutationQueue(
				env,
				"shared.txt",
				async () => {
					active++;
					maxConcurrent = Math.max(maxConcurrent, active);
					holderEntered.resolve();
					await holderRelease.promise;
					active--;
					return "holder";
				},
				context,
			);
			await holderEntered.promise;

			const abortB = new AbortController();
			const queuedB = withFileMutationQueue(
				env,
				"shared.txt",
				async () => {
					active++;
					maxConcurrent = Math.max(maxConcurrent, active);
					active--;
					return "b";
				},
				withAbortSignal(abortB.signal, context),
			);
			await new Promise((resolve) => setTimeout(resolve, 20));
			abortB.abort(new Error("B cancelled"));
			await expect(queuedB).rejects.toThrow("B cancelled");

			const third = withFileMutationQueue(
				env,
				"shared.txt",
				async () => {
					active++;
					maxConcurrent = Math.max(maxConcurrent, active);
					active--;
					return "third";
				},
				context,
			);
			await new Promise((resolve) => setTimeout(resolve, 20));
			expect(maxConcurrent).toBe(1);

			holderRelease.resolve();
			expect(await holder).toBe("holder");
			expect(await third).toBe("third");
			expect(maxConcurrent).toBe(1);
		} finally {
			await env.cleanup(context);
			await rm(cwd, { recursive: true, force: true });
		}
	});

	it("reports accurate remaining line count and positive continuation offset for negative read limit", async () => {
		const { cwd, execute } = await codingSession();
		const path = "twenty.txt";
		await writeFile(join(cwd, path), Array.from({ length: 20 }, (_, i) => `line-${i + 1}`).join("\n"));
		const [page] = await execute(fauxToolCall("read", { path, offset: 1, limit: -5 }));
		expect(page).toContain("5 more lines in file. Use offset=16 to continue.");
	});

	it("prevents fuzzy edit trimEnd from matching mid-line prefixes or non-blank newlines", () => {
		expect(() => applyEdits("const foo_bar = 1;\n", [{ oldText: "foo ", newText: "qux " }], "a.ts")).toThrow(
			/Could not find/,
		);
		expect(() => applyEdits("a();\nb();", [{ oldText: "    \n    ", newText: "\nc();\n" }], "a.ts")).toThrow(
			/Could not find/,
		);
		expect(
			applyEdits("const x = “old”;   \n", [{ oldText: 'const x = "old";  ', newText: 'const x = "new";' }], "a.ts"),
		).toBe('const x = "new";   \n');
		expect(() =>
			applyEdits(
				"const a = “hello”; \nconst a = “hello”; // note\n",
				[{ oldText: 'const a = "hello"; ', newText: "x" }],
				"a.ts",
			),
		).toThrow(/Found 2 occurrences/);
		expect(
			applyEdits("prev\n   \nfoo — bar\n   \nbaz", [{ oldText: "   \nfoo - bar", newText: "replaced" }], "a.ts"),
		).toBe("prev\nreplaced\n   \nbaz");
		expect(
			applyEdits("prev\n   \nfoo — bar\n   \nbaz", [{ oldText: "foo - bar\n   ", newText: "replaced" }], "a.ts"),
		).toBe("prev\n   \nreplaced\nbaz");
	});

	it("does not inflate line count on trailing-newline files in read tool and formats bash timeout without undefined", async () => {
		const cwd = await mkdtemp(join(tmpdir(), "tome-read-bash-carbon-"));
		const env = new NodeExecutionEnv({ cwd });
		try {
			await writeFile(join(cwd, "two.txt"), "a\nb\n");
			const readTool = createReadTool();
			const fakeApi = { env } as never;
			const full = await readTool.execute({ path: "two.txt", offset: 1, limit: 2 }, fakeApi, context);
			expect("diagnostics" in full ? (full.diagnostics ?? []) : undefined).toEqual([]);
			await expect(readTool.execute({ path: "two.txt", offset: 3 }, fakeApi, context)).rejects.toThrow(
				/beyond end of file \(2 lines total\)/,
			);

			const bashTool = createBashTool();
			let removedSpill: string | undefined;
			const fakeEnv = {
				cwd,
				exec: async () => ({
					ok: false as const,
					error: Object.assign(new Error("timed out"), { code: "timeout" as const, spillPath: "/tmp/unused.log" }),
				}),
				remove: async (p: string) => {
					removedSpill = p;
					return { ok: true as const, value: undefined };
				},
			};
			const bashApi = {
				env: fakeEnv,
				output: () => {},
				retainedOutput: () => ({ text: "partial", truncated: false }),
				diagnostic: () => {},
			} as never;
			await expect(bashTool.execute({ command: "sleep 10" }, bashApi, context)).rejects.toThrow(
				/^Command timed out$/,
			);
			expect(removedSpill).toBe("/tmp/unused.log");
		} finally {
			await env.cleanup(context);
			await rm(cwd, { recursive: true, force: true });
		}
	});
});

async function codingSession() {
	const cwd = await mkdtemp(join(tmpdir(), "tome-tool-session-"));
	const env = new NodeExecutionEnv({ cwd });
	const { scripted, models, selected } = scriptedProvider();
	const runtime = createRuntime({ models, env, extensions: [CodingTools] });
	onTestFinished(async () => {
		await runtime.close();
		await env.cleanup(context);
		await rm(cwd, { recursive: true, force: true });
	});
	async function execute(...calls: ReturnType<typeof fauxToolCall>[]) {
		scripted.setResponses([fauxAssistantMessage(calls, { stopReason: "toolUse" }), fauxAssistantMessage("Done")]);
		const conv = await runtime.createConversation({ agent: { model: selected, toolExecution: "sequential" } });
		expect((await conv.prompt("Run the requested operations")).submission.status).toBe("done");
		return (await conv.entries({}, 50)).items.filter(ToolResultEntry.is).map(resultText);
	}
	return { cwd, env, execute };
}

it("limits mutation subjects to the path and preserves a successful edit through invalid follow-ups", async () => {
	const { cwd, execute } = await codingSession();
	const path = "draft.txt";
	const edits = [{ oldText: "one", newText: "1" }];
	expect(createWriteTool().subject?.({ path, content: "private" })).toEqual({ path });
	expect(createEditTool().subject?.({ path, edits })).toEqual({ path });
	await writeFile(join(cwd, path), "one two");
	const [changed, empty, directory, absent] = await execute(
		fauxToolCall("edit", { path, edits, oldText: "two", newText: "2" }),
		fauxToolCall("edit", { path, edits: [] }),
		fauxToolCall("edit", { path: ".", edits }),
		fauxToolCall("edit", { path: "absent", edits }),
	);
	expect(changed).toContain("Successfully replaced 2");
	expect(empty).toContain("at least one replacement");
	expect(directory).toContain("not a file");
	expect(absent).toContain("not_found");
	expect(await readFile(join(cwd, path), "utf8")).toBe("1 2");
});

it("rejects bad timeouts before dispatch and distinguishes an aborted command from an unavailable shell", async () => {
	const { env, execute } = await codingSession();
	const exec = vi
		.spyOn(env, "exec")
		.mockResolvedValueOnce({ ok: false, error: new ExecutionError("aborted", "terminated") })
		.mockResolvedValue({ ok: false, error: new ExecutionError("shell_unavailable", "Missing shell") });
	const command = "echo example";
	const [zero, tooLong, aborted, unavailable] = await execute(
		fauxToolCall("bash", { command, timeout: 0 }),
		fauxToolCall("bash", { command, timeout: 2147484 }),
		fauxToolCall("bash", { command }),
		fauxToolCall("bash", { command }),
	);
	expect(exec).toHaveBeenCalledTimes(2);
	expect(zero).toContain("finite number");
	expect(tooLong).toContain("maximum");
	expect(aborted).toContain("Command aborted");
	expect(unavailable).toContain("Missing shell");
});

it("refreshes the continuation count on append and refuses a repeatedly changing read", async () => {
	const { cwd, env, execute } = await codingSession();
	const path = "log";
	const file = join(cwd, path);
	await writeFile(file, "one\ntwo\n");
	const open = env.openBinaryReader.bind(env);
	let version = 0;
	let closed = 0;
	vi.spyOn(env, "openBinaryReader").mockImplementation(async (...args) => {
		const result = await open(...args);
		if (!result.ok) return result;
		const reader = result.value;
		const close = reader.close.bind(reader);
		vi.spyOn(reader, "close").mockImplementation(async (ctx) => {
			await close(ctx);
			closed++;
		});
		if (closed === 0) {
			const scan = reader.scanLines.bind(reader);
			vi.spyOn(reader, "scanLines").mockImplementationOnce(async (options, ctx) => {
				const first = await scan(options, ctx);
				await appendFile(file, "three\n");
				return first;
			});
		} else {
			const info = reader.info.bind(reader);
			vi.spyOn(reader, "info").mockImplementation(async (ctx) => {
				const current = await info(ctx);
				if (current.ok) current.value.mtimeMs = ++version;
				return current;
			});
		}
		return result;
	});
	const [first, unstable] = await execute(fauxToolCall("read", { path, limit: 1 }), fauxToolCall("read", { path }));
	expect(first).toContain("2 more lines in file");
	expect(unstable).toContain("changed while it was read");
	expect(closed).toBe(2);
});
