import { fauxText, fauxAssistantMessage, fauxToolCall, Type } from "@tome/ai";
import { BACKGROUND_CONTEXT as context } from "@tome/kit/context";
import { it, expect, vi } from "vitest";
import { expectPresent } from "../../../test/expect-present.ts";
import type { ToolRegistration, ToolExecutionResult } from "../src/index.ts";
import { readNestedOutput } from "../src/tools/tool-receipts.ts";
import { claimToolStep } from "../src/tools/tool-step-claims.ts";
import {
	boundContent,
	buildInterruptedToolResult,
	commitToolResultEntry,
	prepareToolResult,
} from "../src/tools/tool-results.ts";
import { turnWorker } from "./turn-worker.ts";
const picture = { type: "image", data: "AAAA", mimeType: "image/png" } as const;
const call = fauxToolCall("sample", {}, { id: "one" });

it.each(["head", "tail"] as const)("retains image and caption order when truncating text from the %s", (retain) => {
	const bounded = boundContent([fauxText("ab"), picture, fauxText("éd")], { retain, maxBytes: 4, maxLines: 2 });
	expect(bounded.content).toEqual(
		retain === "head" ? [fauxText("ab"), picture, fauxText("é")] : [fauxText("b"), picture, fauxText("éd")],
	);
	expect(bounded.droppedBytes).toBe(1);
});

it.each(["absent", "wrong kind", "different call", "different tool", "no result", "no memo entry"])(
	"rejects an invalid tool checkpoint before announcing it (%s)",
	async (mode) => {
		await using f = await turnWorker();
		const event = vi.fn();
		f.chat.subscribe(event);
		const entry = expectPresent((await f.chat.snapshot()).entries[0]);
		const message = {
			role: "toolResult" as const,
			toolCallId: mode === "different call" ? "other" : call.id,
			toolName: mode === "different tool" ? "changed" : call.name,
			content: [],
			isError: false,
			timestamp: 1,
		};
		vi.spyOn(f.store, "appendEntries").mockImplementationOnce(async (_id, _entries, options) => {
			if (mode === "absent") return [];
			const saved = {
				...entry,
				kind: mode === "wrong kind" ? "note" : "tome.tool-result",
				model: mode === "no result" ? [] : [message],
			};
			if (mode === "no memo entry") expectPresent(options?.memo).makeValue([]);
			return [saved];
		});
		await expect(
			commitToolResultEntry(f.host, f.chat.id, call, {}, "result-key", context, {
				doneMemoScopeKey: "done",
				execution: { assistantEntryId: entry.id, runId: "pending" },
			}),
		).rejects.toThrow(/tool (result|entry)/i);
		expect(event).not.toHaveBeenCalled();
	},
);

it("accounts for usage once when a result without output is committed again", async () => {
	await using f = await turnWorker();
	const usage = { ...fauxAssistantMessage("").usage, output: 8, totalTokens: 8 };
	const save = () => commitToolResultEntry(f.host, f.chat.id, call, { usage }, "saved-result", context);
	const first = await save();
	expect(await save()).toEqual(first);
	expect((await f.chat.usage()).tools[call.name]).toMatchObject(usage);
	expect((await f.chat.snapshot()).entries.at(-1)?.model).toMatchObject([{ role: "toolResult", content: [], usage }]);
});

it.each([true, false])(
	"recovers progress without text and preserves any structured status (details=%s)",
	async (details) => {
		await using f = await turnWorker();
		const key = "tool:running";
		await f.store.putProgress(f.chat.id, "run", key, {
			kind: "tool",
			stepKey: "running",
			callId: call.id,
			toolName: call.name,
			output: "",
			droppedBytes: 3,
			droppedLines: 1,
			...(details ? { details: { done: 2 } } : {}),
		});
		const result = await buildInterruptedToolResult(f.host, f.chat.id, "run", key, call.name, context);
		expect(result.output).toEqual([]);
		expect(result.diagnostics).toMatchObject([
			{ code: "truncated", message: "Output truncated: 1 lines, 3 bytes dropped" },
			{ code: "interrupted" },
		]);
		expect(result.details).toEqual(
			details
				? { interrupted: true, partialOutput: "", droppedBytes: 3, droppedLines: 1, toolDetails: { done: 2 } }
				: undefined,
		);
	},
);

it("declines malformed replay returns and distinguishes removed tools from interrupted executions", async () => {
	expect(() => readNestedOutput({ result: {} })).toThrow(/Invalid nested tool workflow result/);
	await using f = await turnWorker();
	const claim = () => claimToolStep(f.store, "tool", f.context, undefined, context);
	expect(await claim()).toEqual({ code: "tool_unavailable" });
	await f.store.putMemo("tool-started:pending:poll", true);
	expect(await claim()).toEqual({ code: "interrupted" });
});

const tool: ToolRegistration = {
	name: "sample",
	description: "Sample result",
	parameters: Type.Object({}),
	structuredOutputSchema: Type.String(),
	execute: async () => ({}),
};
async function prepared(
	result: ToolExecutionResult,
	options: { tool?: ToolRegistration; nested?: boolean; replace?: ToolExecutionResult } = {},
) {
	await using f = await turnWorker(options.replace ? { afterTool: () => options.replace } : {});
	const final = await prepareToolResult({
		host: f.host,
		agent: await f.chat.agent(),
		conversationId: f.chat.id,
		runId: f.context.runId,
		signal: f.context.signal,
		env: undefined,
		call,
		tool: options.tool,
		result,
		nested: options.nested ?? true,
		context,
	});
	return { final, reports: f.report.mock.calls };
}
it("returns a single image as a typed result and keeps mixed output as a sequence", async () => {
	for (const output of [[picture], [picture, fauxText("result")]]) {
		const { final } = await prepared({ output });
		expect(final.structuredOutput).toEqual(output.length === 1 ? picture : output);
	}
});
it("allows hooks to return only details even if the original result has no output", async () => {
	const { final } = await prepared({}, { replace: { details: { size: 3 } } });
	expect(final).toMatchObject({ output: [], details: { size: 3 }, diagnostics: [] });
});
it("tolerates an unregistered tool and reports an invalid structured result at the root", async () => {
	const { final, reports } = await prepared({ structuredOutput: false }, { tool, nested: false });
	expect(final).not.toHaveProperty("structuredOutput");
	expect(reports).toMatchObject([
		[
			expect.objectContaining({ message: expect.stringMatching(/root/) }),
			{ kind: "extension_error" },
			expect.anything(),
		],
	]);
});
it("does not invent a textual diagnostic for a failed structured result with only images", async () => {
	const { final } = await prepared({ output: [picture], isError: true }, { tool });
	expect(final).toMatchObject({ diagnostics: [], isError: true, output: [picture] });
});

it("omits fully discarded fragments but keeps images for either retention policy", () => {
	const mixed = [fauxText("ab"), picture, fauxText("cd")];
	expect(boundContent(mixed, { retain: "head", maxBytes: 1, maxLines: 2 }).content).toEqual([fauxText("a"), picture]);
	expect(boundContent(mixed, { retain: "tail", maxBytes: 1, maxLines: 2 }).content).toEqual([picture, fauxText("d")]);
});

it("rejects a failed structured check even when a getter changes during error reporting", async () => {
	let reads = 0;
	const structuredOutput = {
		get value() {
			return reads++ ? "redacted" : false;
		},
	};
	const { final } = await prepared(
		{ structuredOutput },
		{ tool: { ...tool, structuredOutputSchema: Type.Object({ value: Type.String() }) } },
	);
	expect(final).not.toHaveProperty("structuredOutput");
	expect(final.diagnostics).toEqual([expect.objectContaining({ code: "invalid_structured_output" })]);
});

it("checkpoints the admitted controls and reports completion against the original run", async () => {
	await using f = await turnWorker();
	const event = vi.fn();
	f.chat.subscribe(event);
	const entry = expectPresent((await f.chat.snapshot()).entries[0]);
	const execution = { assistantEntryId: entry.id, runId: "original" };
	const control = { handoff: "first" };
	const stored = commitToolResultEntry(f.host, f.chat.id, call, { control }, "receipt", context, {
		execution,
		doneMemoScopeKey: "saved-control",
	});
	execution.runId = "other";
	control.handoff = "second";
	await stored;
	expect(event).toHaveBeenCalledWith(expect.objectContaining({ type: "tool_end", runId: "original" }));
	expect(await f.store.getMemo("saved-control")).toMatchObject({ control: { handoff: "first" } });
});
