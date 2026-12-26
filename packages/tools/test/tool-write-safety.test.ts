import { expectPresent } from "../../../test/expect-present.ts";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgentActivities, createRuntime, defineExtension, ToolResultEntry } from "@tome/agent";
import { MemoryConversationStore } from "@tome/agent/store";
import { openNodeSqliteStore } from "@tome/agent/store/sqlite/node";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { InlineCodemodeSandbox, loadQuickJSWasm, type CodemodeSandboxBase } from "@tome/codemode";
import { NodeExecutionEnv } from "@tome/environments";
import { expect, test } from "vitest";
import { CODEMODE_STORE_STATE_NS, CodingTools, createCodemodeExtension, createCodemodeTool } from "../src/index.ts";
import { resultText, scriptedProvider } from "./fixtures/tool-run.ts";

test.each(["memory", "sqlite"] as const)(
	"parallel codemode patches retain independent keys and deletions with %s",
	async (backing) => {
		const cwd = await mkdtemp(join(tmpdir(), "tome-codemode-atomic-"));
		const store =
			backing === "memory" ? new MemoryConversationStore() : await openNodeSqliteStore(join(cwd, "store.sqlite"));
		const { scripted, models, selected } = scriptedProvider();
		let arrivals = 0;
		const ready = Promise.withResolvers<void>();
		const runtime = createRuntime({
			models,
			store,
			ownsStore: true,
			extensions: [
				createCodemodeExtension({
					models: false,
					globals: [
						{
							name: "together",
							async execute() {
								if (++arrivals === 2) ready.resolve();
								await ready.promise;
								return null;
							},
						},
					],
				}),
			],
		});
		try {
			const conv = await runtime.createConversation({ agent: { model: selected, toolExecution: "parallel" } });
			await conv.putState(CODEMODE_STORE_STATE_NS, { keep: 3, remove: 0 });
			scripted.setResponses([
				fauxAssistantMessage(
					[
						fauxToolCall(
							"codemode",
							{ code: 'await together(); store("left", 1); store("remove", undefined); return "left";' },
							{ id: "left" },
						),
						fauxToolCall(
							"codemode",
							{ code: 'await together(); store("right", 2); return "right";' },
							{ id: "right" },
						),
					],
					{ stopReason: "toolUse" },
				),
				fauxAssistantMessage("Saved."),
			]);
			expect((await conv.prompt("Save independent values.")).submission.status).toBe("done");
			const entries = (await conv.entries({}, 50)).items.filter(ToolResultEntry.is);
			expect(entries).toHaveLength(2);
			expect(entries.every((entry) => resultText(entry).includes("Script completed"))).toBe(true);
			expect(await conv.getState(CODEMODE_STORE_STATE_NS)).toEqual({ keep: 3, left: 1, right: 2 });
		} finally {
			ready.resolve();
			await runtime.close();
			await rm(cwd, { recursive: true, force: true });
		}
	},
);

test("a legacy tool adapter can run read-only scripts and reports unsupported state writes", async () => {
	const { scripted, models, selected } = scriptedProvider();
	const tool = createCodemodeTool({ models: false });
	const legacyTool: typeof tool = {
		...tool,
		execute(args, { updateStateWithMemo: _atomic, ...api }, context) {
			return tool.execute(args, api, context);
		},
	};
	const runtime = createRuntime({ models, extensions: [defineExtension({ name: "legacy", tools: [legacyTool] })] });
	try {
		scripted.setResponses([
			fauxAssistantMessage([fauxToolCall("codemode", { code: "return 42;" }, { id: "read" })], {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage([fauxToolCall("codemode", { code: 'store("count", 1);' }, { id: "write" })], {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage("Finished."),
		]);
		const conv = await runtime.createConversation({ agent: { model: selected } });
		expect((await conv.prompt("Run both scripts.")).submission.status).toBe("done");
		const entries = (await conv.entries({}, 50)).items.filter(ToolResultEntry.is);
		expect(entries.map(resultText)).toEqual([
			expect.stringContaining("42"),
			expect.stringContaining("requires atomic updateStateWithMemo"),
		]);
		expect(await conv.getState(CODEMODE_STORE_STATE_NS)).toBeUndefined();
	} finally {
		await runtime.close();
	}
});

test.each(["host-close", "context-abort"] as const)(
	"codemode %s leaves the activity available for a fresh-sandbox retry",
	async (reason) => {
		const { models, selected } = scriptedProvider();
		const entered = Promise.withResolvers<void>();
		let sandbox: CodemodeSandboxBase | undefined;
		let sandboxCount = 0;
		let holds = 0;
		const runtime = createRuntime({
			models,
			extensions: [
				createCodemodeExtension({
					models: false,
					sandbox: () => {
						sandboxCount++;
						sandbox = new InlineCodemodeSandbox({ wasm: loadQuickJSWasm() });
						return sandbox;
					},
					globals: [
						{
							name: "hold",
							async execute(_args, _api, callContext) {
								if (++holds > 1) return null;
								entered.resolve();
								await new Promise<void>((resolve) => {
									if (callContext.abortSignal?.aborted) resolve();
									else callContext.abortSignal?.addEventListener("abort", () => resolve(), { once: true });
								});
								return null;
							},
						},
					],
				}),
			],
		});
		const { activities, close } = createAgentActivities({
			store: runtime.store,
			stream: runtime.stream,
			models: () => models,
			registry: runtime.registry,
		});
		const controller = new AbortController();
		try {
			const conv = await runtime.createConversation({ agent: { model: selected } });
			const code = 'await hold(); store("completed", true); return "finished";';
			const [assistant] = await runtime.store.appendEntries(conv.id, [
				{
					kind: "tome.assistant",
					model: [
						fauxAssistantMessage([fauxToolCall("codemode", { code }, { id: "interrupted" })], {
							stopReason: "toolUse",
						}),
					],
				},
			]);
			if (!assistant) throw new Error("Missing assistant fixture");
			const input = {
				conversationId: conv.id,
				assistantEntryId: assistant.id,
				callId: "interrupted",
				args: { code },
			};
			const activityContext = (attempt: number, signal: AbortSignal) => ({
				runId: "interrupted-run",
				stepKey: "codemode-exec",
				attempt,
				signal,
				heartbeat() {},
			});
			const first = activities["tool.exec"](input, activityContext(1, controller.signal));
			await entered.promise;
			if (reason === "host-close") {
				if (!sandbox) throw new Error("Sandbox was not created");
				await sandbox.close();
				expect(
					await Promise.race([
						first.then(
							() => "settled",
							() => "rejected",
						),
						new Promise<string>((resolve) => setTimeout(() => resolve("waiting"), 20)),
					]),
				).toBe("waiting");
			}
			controller.abort(new Error("Invocation cancelled"));
			await expect(first).rejects.toThrow("Invocation cancelled");
			expect(await conv.getState(CODEMODE_STORE_STATE_NS)).toBeUndefined();
			expect((await conv.entries({}, 50)).items.filter(ToolResultEntry.is)).toHaveLength(0);
			expect(await activities["tool.exec"](input, activityContext(2, new AbortController().signal))).toMatchObject({
				kind: "done",
				isError: false,
			});
			expect(sandboxCount).toBe(2);
			expect(await conv.getState(CODEMODE_STORE_STATE_NS)).toEqual({ completed: true });
		} finally {
			controller.abort();
			await close();
			await runtime.close();
		}
	},
);

test.each([
	{ edits: [{ oldText: "ana", newText: "X" }], reason: "Found 2 occurrences" },
	{ edits: "[", reason: "edits" },
	{ edits: "null", reason: "edits" },
])("an invalid edit leaves the file unchanged ($edits)", async ({ edits, reason }) => {
	const cwd = await mkdtemp(join(tmpdir(), "tome-edit-unique-"));
	const env = new NodeExecutionEnv({ cwd });
	const { scripted, models, selected } = scriptedProvider();
	const runtime = createRuntime({ models, env, extensions: [CodingTools] });
	try {
		await writeFile(join(cwd, "fruit.txt"), "banana\n");
		scripted.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall(
						"edit",
						{
							path: "fruit.txt",
							edits,
							...(typeof edits === "string" ? { oldText: "banana", newText: "oops" } : {}),
						},
						{ id: "ambiguous" },
					),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Checked."),
		]);
		const conv = await runtime.createConversation({ agent: { model: selected } });
		await conv.prompt("Replace a unique match.");
		const [entry] = (await conv.entries({}, 50)).items.filter(ToolResultEntry.is);
		if (!entry) throw new Error("Missing tool result");
		expect(await readFile(join(cwd, "fruit.txt"), "utf8")).toBe("banana\n");
		expect(resultText(entry)).toContain(reason);
	} finally {
		await runtime.close();
		await env.cleanup();
		await rm(cwd, { recursive: true, force: true });
	}
});

test("coding edit preserves untouched Unicode punctuation, trailing spaces, mixed line endings, exact matches over lookalikes, and reflects line-ending diffs", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "tome-edit-fidelity-"));
	const env = new NodeExecutionEnv({ cwd });
	const { scripted, models, selected } = scriptedProvider();
	const runtime = createRuntime({ models, env, extensions: [CodingTools] });
	try {
		await writeFile(join(cwd, "unicode.ts"), "const x = \u201cold\u201d; // \u201cleave me\u201d  \n");
		await writeFile(join(cwd, "mixed.txt"), "first\r\nsecond\nthird\r\n");
		await writeFile(join(cwd, "lookalike.ts"), 'const exact = "target";\nconst curly = \u201ctarget\u201d;\n');
		await writeFile(join(cwd, "crlf.txt"), "one\r\ntwo\r\nthree\r\n");
		await writeFile(join(cwd, "eol.txt"), "alpha\r\nbeta\n");

		scripted.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall(
						"edit",
						{ path: "unicode.ts", edits: [{ oldText: '"old"', newText: '"new"' }] },
						{ id: "e-uni" },
					),
					fauxToolCall(
						"edit",
						{ path: "mixed.txt", edits: [{ oldText: "second", newText: "SECOND" }] },
						{ id: "e-mix" },
					),
					fauxToolCall(
						"edit",
						{ path: "lookalike.ts", edits: [{ oldText: '"target"', newText: '"updated"' }] },
						{ id: "e-look" },
					),
					fauxToolCall(
						"edit",
						{ path: "crlf.txt", edits: [{ oldText: "two", newText: "two-a\ntwo-b" }] },
						{ id: "e-crlf" },
					),
					fauxToolCall(
						"edit",
						{ path: "eol.txt", edits: [{ oldText: "alpha\r\n", newText: "alpha\n" }] },
						{ id: "e-eol" },
					),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Done."),
		]);

		const conv = await runtime.createConversation({
			agent: { model: selected, toolExecution: "sequential" },
		});
		const res = await conv.prompt("Apply targeted edits.");
		expect(res.submission.status).toBe("done");

		const results = (await conv.entries({}, 50)).items.filter(ToolResultEntry.is);
		expect(results).toHaveLength(5);
		for (const entry of results) {
			const msg = entry.model?.find((m) => m.role === "toolResult");
			expect(msg?.role === "toolResult" && msg.isError).toBe(false);
		}

		expect(await readFile(join(cwd, "unicode.ts"), "utf8")).toBe('const x = "new"; // \u201cleave me\u201d  \n');
		expect(await readFile(join(cwd, "mixed.txt"), "utf8")).toBe("first\r\nSECOND\nthird\r\n");
		expect(await readFile(join(cwd, "lookalike.ts"), "utf8")).toBe(
			'const exact = "updated";\nconst curly = \u201ctarget\u201d;\n',
		);
		expect(await readFile(join(cwd, "crlf.txt"), "utf8")).toBe("one\r\ntwo-a\r\ntwo-b\r\nthree\r\n");
		expect(await readFile(join(cwd, "eol.txt"), "utf8")).toBe("alpha\nbeta\n");

		const eolMsg = expectPresent(results[4]).model?.find((m) => m.role === "toolResult");
		const eolDetails = (eolMsg?.role === "toolResult" ? eolMsg.details : undefined) as {
			diff: string;
			patch: string;
			firstChangedLine?: number;
		};
		expect(eolDetails.firstChangedLine).toBe(1);
		expect(eolDetails.patch).toContain("-alpha\r");
		expect(eolDetails.patch).toContain("+alpha");
	} finally {
		await runtime.close();
		await env.cleanup();
		await rm(cwd, { recursive: true, force: true });
	}
});

test("explicit conversation cancellation discards a codemode script's uncommitted writes", async () => {
	const { scripted, models, selected } = scriptedProvider();
	const entered = Promise.withResolvers<void>();
	const aborted = Promise.withResolvers<void>();
	const runtime = createRuntime({
		models,
		extensions: [
			createCodemodeExtension({
				models: false,
				globals: [
					{
						name: "hold",
						async execute(_args, _api, callContext) {
							entered.resolve();
							await new Promise<void>((resolve) => {
								const done = () => {
									aborted.resolve();
									resolve();
								};
								if (callContext.abortSignal?.aborted) done();
								else callContext.abortSignal?.addEventListener("abort", done, { once: true });
							});
							return null;
						},
					},
				],
			}),
		],
	});
	try {
		scripted.setResponses([
			fauxAssistantMessage(
				[fauxToolCall("codemode", { code: 'store("uncommitted", true); await hold();' }, { id: "cancelled" })],
				{ stopReason: "toolUse" },
			),
		]);
		const conv = await runtime.createConversation({ agent: { model: selected } });
		const handle = await conv.submit({ type: "input", content: "Work until cancelled." });
		await entered.promise;
		await conv.abort("User cancelled");
		await aborted.promise;
		expect((await handle.wait()).settlement).toEqual({ status: "unanswered", reason: "aborted" });
		expect(await conv.getState(CODEMODE_STORE_STATE_NS)).toBeUndefined();
	} finally {
		await runtime.close();
	}
});

test("coding write and edit use exact paths for literal whitespace and leading @ while read preserves fallback", async () => {
	const cwd = await mkdtemp(join(tmpdir(), "tome-exact-paths-"));
	const env = new NodeExecutionEnv({ cwd });
	const { scripted, models, selected } = scriptedProvider();
	const runtime = createRuntime({ models, env, extensions: [CodingTools] });
	const nbspName = "a\u00a0b.txt";
	const spaceName = "a b.txt";
	const atName = "@note.txt";
	const plainName = "note.txt";
	try {
		await writeFile(join(cwd, nbspName), "nbsp-original\n");
		await writeFile(join(cwd, spaceName), "space-original\n");
		await writeFile(join(cwd, atName), "at-original\n");
		await writeFile(join(cwd, plainName), "plain-original\n");
		await writeFile(join(cwd, "only-plain.txt"), "only-plain\n");
		scripted.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall("write", { path: nbspName, content: "nbsp-written\n" }, { id: "w-nbsp" }),
					fauxToolCall("write", { path: atName, content: "at-written\n" }, { id: "w-at" }),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage(
				[
					fauxToolCall(
						"edit",
						{ path: nbspName, edits: [{ oldText: "nbsp-written", newText: "nbsp-edited" }] },
						{ id: "e-nbsp" },
					),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage(
				[
					fauxToolCall("read", { path: nbspName }, { id: "r-exact" }),
					fauxToolCall("read", { path: "@only-plain.txt" }, { id: "r-fallback" }),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Done."),
		]);
		const conv = await runtime.createConversation({ agent: { model: selected } });
		expect((await conv.prompt("Update exact files and read.")).submission.status).toBe("done");
		expect(await readFile(join(cwd, nbspName), "utf8")).toBe("nbsp-edited\n");
		expect(await readFile(join(cwd, spaceName), "utf8")).toBe("space-original\n");
		expect(await readFile(join(cwd, atName), "utf8")).toBe("at-written\n");
		expect(await readFile(join(cwd, plainName), "utf8")).toBe("plain-original\n");
		const results = (await conv.entries({}, 50)).items.filter(ToolResultEntry.is).map(resultText);
		expect(results.some((text) => text.includes("nbsp-edited"))).toBe(true);
		expect(results.some((text) => text.includes("only-plain"))).toBe(true);
	} finally {
		await runtime.close();
		await env.cleanup();
		await rm(cwd, { recursive: true, force: true });
	}
});
