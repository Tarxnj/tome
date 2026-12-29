import { appendFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { createRuntime, ToolResultEntry } from "@tome/agent";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { DEFAULT_MAX_BYTES } from "@tome/kit/output";
import { BACKGROUND_CONTEXT as context, withAbortSignal } from "@tome/kit/context";
import { ExecutionError, FileError, getOrThrow, NodeExecutionEnv } from "@tome/environments";
import { describe, expect, expectTypeOf, it, onTestFinished, vi } from "vitest";
import {
	CodingTools,
	createCodingTools,
	createReadOnlyTools,
	createPowerShellTool,
	createEditTool,
	createWriteTool,
	type EditToolDetails,
} from "../src/index.ts";
import { resultText, scriptedProvider } from "./fixtures/tool-run.ts";
import { applyEdits } from "../src/coding/edit-diff.ts";
import { withFileMutationQueue } from "../src/coding/file-mutation-queue.ts";
import { resolveReadToolPath } from "../src/coding/tool-paths.ts";

describe("coding tool file operations", () => {
	it("uses a relative workspace only once for shell commands and file details", async () => {
		const { env, results } = await codingSession();
		const dir = await mkdtemp(join(process.cwd(), ".tome-relative-"));
		onTestFinished(() => rm(dir, { recursive: true, force: true }));
		env.cwd = relative(process.cwd(), dir);
		const [written, edited, command] = await results(
			fauxToolCall("write", { path: "note.txt", content: "draft" }),
			fauxToolCall("edit", { path: "note.txt", oldText: "draft", newText: "checked" }),
			fauxToolCall("bash", { command: "cat note.txt" }),
		);
		expect(command?.model?.[0]).toMatchObject({ role: "toolResult", isError: false });
		if (command) expect(resultText(command)).toContain("checked");
		for (const entry of [written, edited]) {
			expect(entry?.model?.[0]).toMatchObject({ role: "toolResult", isError: false, details: { path: "note.txt" } });
		}
	});

	it("keeps the working directory literal when trying alternate spellings for a read", async () => {
		const { cwd, env, results } = await codingSession();
		env.cwd = join(cwd, "Work's");
		const other = join(cwd, "Work’s");
		await mkdir(env.cwd);
		await mkdir(other);
		await writeFile(join(other, "report"), "different project");
		await writeFile(join(other, "today’s report"), "different project");
		await writeFile(join(env.cwd, "today’s report"), "current project");
		const [missing, ...local] = await results(
			fauxToolCall("read", { path: "report" }),
			fauxToolCall("read", { path: "today's report" }),
			fauxToolCall("read", { path: pathToFileURL(join(env.cwd, "today's report")).href }),
		);
		expect(missing?.model?.[0]).toMatchObject({ role: "toolResult", isError: true });
		expect(local.map(resultText)).toEqual(["current project", "current project"]);
	});

	it("recognizes an alternate timestamp in a percent-encoded file URL", async () => {
		const { cwd, execute } = await codingSession();
		await writeFile(join(cwd, "review #1 9\u202fPM.txt"), "late notes");
		const path = pathToFileURL(join(cwd, "review #1 9 PM.txt")).href;
		expect(await execute(fauxToolCall("read", { path }))).toEqual(["late notes"]);
	});

	it("never substitutes a different directory for a missing scoped path", async () => {
		const cwd = await mkdtemp(join(tmpdir(), "tome-scope-"));
		const env = new NodeExecutionEnv({ cwd });
		try {
			await mkdir(join(cwd, "types"));
			await writeFile(join(cwd, "types/global.d.ts"), "another package");
			expect(await resolveReadToolPath(env, "@missing.txt", context)).toBe(join(cwd, "@missing.txt"));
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

	it.each(["\n", "\r\n"])("never directs the next read past a final %j", async (ending) => {
		const { cwd, results } = await codingSession();
		const line = "x".repeat(DEFAULT_MAX_BYTES + 1 - ending.length) + ending;
		await writeFile(join(cwd, "complete.txt"), line);
		await writeFile(join(cwd, "longer.txt"), `${line}last`);
		const [complete, more] = await results(
			fauxToolCall("read", { path: "complete.txt" }),
			fauxToolCall("read", { path: "longer.txt" }),
		);
		const message = complete?.data?.diagnostics.find((note) => note.code === "truncated")?.message;
		expect(message).toContain("Showing lines 1-1 of 1");
		expect(message).not.toContain("offset=");
		expect(more?.data?.diagnostics[0]?.message).toContain("Use offset=2 to continue.");
	});

	it("reports accurate remaining line count and positive continuation offset for negative read limit", async () => {
		const { cwd, execute } = await codingSession();
		const path = "twenty.txt";
		await writeFile(join(cwd, path), Array.from({ length: 20 }, (_, i) => `line-${i + 1}`).join("\n"));
		const [page] = await execute(fauxToolCall("read", { path, offset: 1, limit: -5 }));
		expect(page).toContain("5 more lines in file. Use offset=16 to continue.");
	});

	it("reports one remaining line and a single-line file without counting the final newline", async () => {
		const { cwd, execute } = await codingSession();
		await writeFile(join(cwd, "page.txt"), "one\ntwo\nthree\n");
		await writeFile(join(cwd, "single.txt"), "one\n");
		const [middle, past] = await execute(
			fauxToolCall("read", { path: "page.txt", offset: 2, limit: 1 }),
			fauxToolCall("read", { path: "single.txt", offset: 2 }),
		);
		expect(middle).toContain("1 more line in file. Use offset=3 to continue.");
		expect(past).toContain("beyond end of file (1 line total)");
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
		const { cwd, env, results } = await codingSession();
		await writeFile(join(cwd, "two.txt"), "a\nb\n");
		const timeout = new ExecutionError("timeout", "timed out");
		timeout.spillPath = "/tmp/unused.log";
		const exec = vi.spyOn(env, "exec").mockImplementation(async (_, options, ctx) => {
			options?.onOutput?.("partial", ctx, { stream: "stdout" });
			return { ok: false, error: timeout };
		});
		const removed = vi.spyOn(env, "remove").mockResolvedValue({ ok: true, value: undefined });
		const [full, beyond, timedOut] = await results(
			fauxToolCall("read", { path: "two.txt", offset: 1, limit: 2 }),
			fauxToolCall("read", { path: "two.txt", offset: 3 }),
			fauxToolCall("bash", { command: "sleep 10" }),
		);
		expect(full?.data?.diagnostics).toEqual([]);
		expect(beyond?.data?.diagnostics[0]?.message).toContain("beyond end of file (2 lines total)");
		expect(timedOut?.data?.diagnostics[0]?.message).toBe("Command timed out");
		expect(removed).toHaveBeenCalledWith(timeout.spillPath, { force: true }, exec.mock.calls[0]?.[2]);
	});
});

async function codingSession(extension = CodingTools) {
	const cwd = await mkdtemp(join(tmpdir(), "tome-tool-session-"));
	const env = new NodeExecutionEnv({ cwd });
	const { scripted, models, selected } = scriptedProvider();
	const runtime = createRuntime({ models, env, extensions: [extension] });
	onTestFinished(async () => {
		await runtime.close();
		await env.cleanup(context);
		await rm(cwd, { recursive: true, force: true });
	});
	async function results(...calls: ReturnType<typeof fauxToolCall>[]) {
		scripted.setResponses([fauxAssistantMessage(calls, { stopReason: "toolUse" }), fauxAssistantMessage("Done")]);
		const conv = await runtime.createConversation({ agent: { model: selected, toolExecution: "sequential" } });
		expect((await conv.prompt("Run the requested operations")).submission.status).toBe("done");
		return (await conv.entries({}, 50)).items.filter(ToolResultEntry.is);
	}
	async function execute(...calls: ReturnType<typeof fauxToolCall>[]) {
		return (await results(...calls)).map(resultText);
	}
	return { cwd, env, execute, results };
}

it("keeps the start of a file and the end of a command under the same line budget", async () => {
	const { cwd, results } = await codingSession(createCodingTools({ maxLines: 2 }));
	await writeFile(join(cwd, "report.txt"), "one\ntwo\nthree\n");
	const [file, shell] = await results(
		fauxToolCall("read", { path: "report.txt" }),
		fauxToolCall("bash", { command: "cat report.txt" }),
	);
	expect(file?.model?.[0]?.content[0]).toEqual({ type: "text", text: "one\ntwo" });
	expect(file?.data?.diagnostics[0]?.message).toContain("Use offset=3");
	expect(shell?.model?.[0]?.content[0]).toEqual({ type: "text", text: "two\nthree\n" });
	expect(shell?.data?.diagnostics).toContainEqual(expect.objectContaining({ code: "full_output" }));
});

it("counts UTF-8 preview bytes and resumes at the next source byte in a read-only agent", async () => {
	const { cwd, results } = await codingSession(createReadOnlyTools({ maxBytes: 5 }));
	await writeFile(join(cwd, "wide.txt"), "文字");
	await writeFile(join(cwd, "malformed.txt"), Uint8Array.of(255, 255, 255));
	const [wide, malformed] = await results(
		fauxToolCall("read", { path: "wide.txt" }),
		fauxToolCall("read", { path: "malformed.txt" }),
	);
	expect(wide?.model?.[0]?.content[0]).toEqual({ type: "text", text: "文" });
	expect(wide?.data?.diagnostics[0]?.message).toContain("tail -c +4");
	expect(malformed?.model?.[0]?.content[0]).toEqual({ type: "text", text: "\ufffd" });
	expect(malformed?.data?.diagnostics[0]?.message).toContain("tail -c +2");
});

it("rejects invalid preview limits before opening a file or starting a shell", () => {
	expect(() => createCodingTools({ maxBytes: 0 })).toThrow(/maxBytes/);
	expect(() => createReadOnlyTools({ maxLines: -1 })).toThrow(/maxLines/);
	expect(() => createPowerShellTool({ maxLines: 0.5 })).toThrow(/maxLines/);
});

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
	expect(changed).toContain("Successfully replaced 2 blocks in");
	expect(empty).toContain("at least one replacement");
	expect(directory).toContain("not a file");
	expect(absent).toContain("not_found");
	expect(await readFile(join(cwd, path), "utf8")).toBe("1 2");
});

it("includes the workspace-relative path in successful edit details", async () => {
	expectTypeOf<EditToolDetails["path"]>().toBeString();
	const { cwd, results } = await codingSession();
	const path = join(cwd, "draft.txt");
	await writeFile(path, "draft");
	const [entry] = await results(fauxToolCall("edit", { path, edits: [{ oldText: "draft", newText: "final" }] }));
	expect(entry?.model?.[0]).toMatchObject({ role: "toolResult", isError: false, details: { path: "draft.txt" } });
});

it("edits a Windows text file without leaving half of a line break or losing its byte order mark", async () => {
	const { cwd, execute } = await codingSession();
	const path = "windows.txt";
	await writeFile(join(cwd, path), "\ufeffone\r\ntwo\r\nthree");
	const [first, second] = await execute(
		fauxToolCall("edit", { path, edits: { oldText: "\ntwo", newText: "" } }),
		fauxToolCall("edit", { path, oldText: "\nthree", newText: "\nlast\nline" }),
	);
	expect(first).toContain("Successfully replaced 1 block in");
	expect(second).toContain("Successfully replaced 1 block in");
	expect(await readFile(join(cwd, path), "utf8")).toBe("\ufeffone\r\nlast\r\nline");
});

it("refuses malformed Unicode input before it can corrupt a file", async () => {
	const { cwd, execute } = await codingSession();
	const path = "unicode.txt";
	await writeFile(join(cwd, path), "😀 hello");
	const messages = await execute(
		fauxToolCall("edit", { path, edits: [{ oldText: "\ud83d", newText: "a" }] }),
		fauxToolCall("edit", { path, edits: [{ oldText: "hello", newText: "\udc00" }] }),
		fauxToolCall("write", { path, content: "test\ud800" }),
	);
	for (const message of messages) expect(message).toMatch(/Unicode/);
	expect(await readFile(join(cwd, path), "utf8")).toBe("😀 hello");
});

it("reports an inherited pipe separately from a failed command and keeps its exit code", async () => {
	const { env, results } = await codingSession();
	const exec = vi.spyOn(env, "exec").mockResolvedValue({ ok: true, value: { exitCode: 17, outputDetached: true } });
	const [result] = await results(fauxToolCall("bash", { command: "project-build" }));
	expect(exec).toHaveBeenCalledOnce();
	expect(result?.data?.diagnostics).toEqual(
		expect.arrayContaining([
			expect.objectContaining({ code: "output_detached", severity: "warn" }),
			expect.objectContaining({ code: "exit_code", message: "Command exited with code 17" }),
		]),
	);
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

it.each([
	{ offset: 1, updated: "a\nlonger\n", expected: "a" },
	{ offset: 3, updated: "a\nthree\nlatest\n", expected: "latest" },
])(
	"reselects line $offset when an in-place rewrite grows the file after a scan",
	async ({ offset, updated, expected }) => {
		const { cwd, env, results } = await codingSession();
		const path = "log";
		const file = join(cwd, path);
		await writeFile(file, "one\ntwo\n");
		const open = env.openBinaryReader.bind(env);
		vi.spyOn(env, "openBinaryReader").mockImplementationOnce(async (...args) => {
			const result = await open(...args);
			if (!result.ok) return result;
			const reader = result.value;
			const scan = reader.scanLines.bind(reader);
			vi.spyOn(reader, "scanLines").mockImplementationOnce(async (range, ctx) => {
				const first = await scan(range, ctx);
				await writeFile(file, updated);
				return first;
			});
			return result;
		});
		const [page] = await results(fauxToolCall("read", { path, offset, limit: 1 }));
		expect(page?.model?.[0]?.content[0]).toEqual({ type: "text", text: expected });
		if (offset === 1) expect(page?.data?.diagnostics[0]?.message).toContain("1 more line in file. Use offset=2");
		else expect(page?.data?.diagnostics).toEqual([]);
	},
);

it.skipIf(process.platform === "win32").each([
	{ offset: 1, bytes: [] },
	{ offset: 1.5, bytes: [] },
	{ offset: 1, bytes: [0xff] },
	{ offset: 1, bytes: [0xe2, 0x82] },
	{ offset: 1, bytes: [0xef, 0xbf, 0xbd] },
])(
	"a long-line read at offset $offset with bytes $bytes resumes at the next source byte",
	async ({ offset, bytes }) => {
		const { cwd, env, results } = await codingSession();
		const path = "user's log.txt";
		const prefix = "a".repeat(DEFAULT_MAX_BYTES - (bytes.length ? 3 : 0));
		const preview = prefix + (bytes.length ? "\ufffd" : "");
		const line = Buffer.concat([Buffer.from(prefix), Buffer.from(bytes), Buffer.from("last bytes\n")]);
		await writeFile(join(cwd, path), line);
		const [result] = await results(fauxToolCall("read", { path: `@${path}`, offset }));
		expect(result && resultText(result).startsWith(preview)).toBe(true);
		const warning = result?.data?.diagnostics.find((note) => note.code === "truncated")?.message;
		expect.soft(warning).toContain(`Line 1 is ${line.length - 1} bytes`);
		const hint = warning?.split("Use bash: ")[1];
		if (!hint) throw new Error("Missing shell command");
		let tail = "";
		const { exitCode } = getOrThrow(
			await env.exec(
				hint,
				{
					onOutput: (chunk) => {
						tail += chunk;
					},
				},
				context,
			),
		);
		expect(tail).toBe("last bytes\n");
		expect(exitCode).toBe(0);
	},
);

it("does not rewrite unrelated bytes when the source cannot be decoded as UTF-8", async () => {
	const { cwd, execute } = await codingSession();
	const path = "notes.txt";
	const original = Buffer.from([0x61, 0x62, 0x63, 0x0a, 0xe9, 0x78, 0x0a]);
	await writeFile(join(cwd, path), original);
	const [message] = await execute(fauxToolCall("edit", { path, edits: [{ oldText: "abc", newText: "xyz" }] }));
	expect.soft(await readFile(join(cwd, path))).toEqual(original);
	expect(message).toContain("UTF-8");
});

it.skipIf(process.platform === "win32")(
	"resumes long Unicode lines exactly across the file BOM and a later literal BOM",
	async () => {
		const { cwd, env, results } = await codingSession();
		const path = "data.txt";
		const body = "🪐".repeat(12800);
		await writeFile(join(cwd, path), `\ufeff${body}tail\n\ufeff${body}end\n`);
		const pages = await results(...[1, 2].map((offset) => fauxToolCall("read", { path, offset })));
		for (const [index, page] of pages.entries()) {
			const hint = page?.data?.diagnostics.find((note) => note.code === "truncated")?.message.split("Use bash: ")[1];
			if (!hint) throw new Error("Missing continuation");
			let rest = "";
			getOrThrow(
				await env.exec(
					hint,
					{
						onOutput: (text) => {
							rest += text;
						},
					},
					context,
				),
			);
			const output = page.model?.flatMap((m) =>
				m.role === "toolResult" ? m.content.flatMap((p) => (p.type === "text" ? [p.text] : [])) : [],
			)[0];
			expect.soft(output?.startsWith(index ? "\ufeff🪐" : "🪐")).toBe(true);
			expect.soft(rest).toBe(index ? "🪐end\n" : "tail\n");
		}
	},
);

it("reports an aborted edit when the environment cancels before dispatch", async () => {
	const { cwd, env, execute } = await codingSession();
	const path = "unchanged.txt";
	await writeFile(join(cwd, path), "original");
	vi.spyOn(env, "writeFile").mockResolvedValueOnce({ ok: false, error: new FileError("aborted", "Write cancelled") });
	const [message] = await execute(
		fauxToolCall("edit", { path, edits: [{ oldText: "original", newText: "changed" }] }),
	);
	expect(message).toContain("aborted");
	expect(await readFile(join(cwd, path), "utf8")).toBe("original");
});
