import { expect, test } from "vitest";
import { stream } from "../src/api/openai/responses.ts";
import type { AssistantMessageEvent, Model, Tool } from "../src/types.ts";
import { normalizeContext } from "../src/utils/transcript.ts";
import { isContextOverflow } from "../src/utils/overflow.ts";
import { calculateContextTokens } from "../src/utils/token-estimates.ts";

const model: Model<"openai-responses"> = {
	id: "stream-fixture",
	name: "Stream fixture",
	api: "openai-responses",
	provider: "openai",
	baseUrl: "https://provider.invalid/v1",
	reasoning: true,
	input: ["text"],
	contextWindow: 1000,
	maxTokens: 500,
	cost: { input: 1, output: 2, cacheRead: 0.5, cacheWrite: 1 },
	compat: { supportsOpenAIGrammarTools: true },
};
const grammar: Tool = {
	name: "source",
	description: "Submit source text",
	parameters: { type: "object", properties: { source: { type: "string" } }, required: ["source"] },
	constrainedSampling: { type: "grammar", variants: { openai_lark: "start: /.+/" } },
};
const context = normalizeContext({
	tools: [grammar],
	messages: [{ role: "user", content: "test input", timestamp: 1 }],
});
const terminal = (status = "completed", extra: object = {}) => ({
	type: "response.completed",
	response: { id: "result", status, ...extra },
});
function run(events: object[]) {
	return stream(model, context, {
		apiKey: "synthetic-test-key",
		maxRetries: 0,
		fetch: async () =>
			new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""), {
				headers: { "content-type": "text/event-stream" },
			}),
	});
}

const read = { type: "function_call", id: "fc_file", call_id: "call_file", name: "read", arguments: "{}" };
const added = { type: "response.output_item.added", output_index: 0, item: read };
const finished = { ...added, type: "response.output_item.done" };

test.each([
	[finished, finished],
	[finished, { ...finished, output_index: 1, item: { ...read, id: "another" } }],
	[added, { ...finished, item: { ...read, call_id: "different" } }],
	[added, { ...finished, item: { ...read, name: "write" } }],
	[added, { ...finished, item: { ...read, id: "other" } }],
	[
		{ ...added, item: { ...read, namespace: "internal" } },
		{ ...finished, item: { ...read, namespace: "external" } },
	],
	[
		added,
		{ type: "response.function_call_arguments.done", output_index: 0, item_id: "other", arguments: "{}" },
		finished,
	],
	[{ ...finished, item: { ...read, call_id: "" } }],
	[{ ...finished, item: { ...read, name: "" } }],
])("an ambiguous Responses tool call fails before dispatch (%#)", async (...frames) => {
	const source = run([...frames, terminal()]);
	const calls = [];
	for await (const event of source) if (event.type === "toolcall_end") calls.push(event.toolCall.name);
	expect((await source.result()).stopReason).toBe("error");
	expect(calls.length).toBeLessThanOrEqual(1);
});

test("a function call without an optional item ID keeps its call ID", async () => {
	const source = run([{ ...finished, item: { ...read, id: undefined } }, terminal()]);
	expect(await source.result()).toMatchObject({ stopReason: "toolUse", content: [{ id: "call_file" }] });
});

test("invalid text chunks cannot become visible as literal undefined", async () => {
	const source = run([
		{ ...added, item: { type: "message", id: "msg", content: [] } },
		{ type: "response.output_text.delta", output_index: 0 },
		terminal(),
	]);
	const deltas = [];
	for await (const event of source) if (event.type === "text_delta") deltas.push(event.delta);
	expect(deltas).toEqual([]);
	expect((await source.result()).stopReason).toBe("error");
});

test("a terminal response ends the stream even when a proxy appends an error", async () => {
	const result = await run([terminal(), { type: "error", code: "late", message: "late frame" }]).result();
	expect(result).toMatchObject({ stopReason: "stop", responseId: "result" });
});

test("failed Responses preserve the provider receipt, usage and cause", async () => {
	const result = await run([
		{
			type: "response.failed",
			response: {
				id: "partial",
				status: "failed",
				error: { code: "interrupted", message: "stream cut short" },
				usage: { input_tokens: 3, output_tokens: 2, total_tokens: 5 },
			},
		},
	]).result();
	expect(result).toMatchObject({
		stopReason: "error",
		rawStopReason: "failed",
		responseId: "partial",
		errorMessage: "interrupted: stream cut short",
		usage: { input: 3, output: 2, totalTokens: 5 },
	});
});

test.each(["field", "content part"])("a final %s fills missing text and refusal deltas only once", async (kind) => {
	const item = { type: "message", id: "msg", role: "assistant", content: [] };
	const first = { output_index: 0, content_index: 0, item_id: item.id };
	const completed =
		kind === "field"
			? { ...first, type: "response.output_text.done", text: "Result: " }
			: { ...first, type: "response.content_part.done", part: { type: "output_text", text: "Result: " } };
	const refused =
		kind === "field"
			? { type: "response.refusal.done", refusal: "Declined" }
			: { type: "response.content_part.done", part: { type: "refusal", refusal: "Declined" } };
	const source = run([
		{ type: "response.output_item.added", output_index: 0, item },
		{ ...first, type: "response.output_text.delta", delta: "Res" },
		{ ...first, type: "response.content_part.done" },
		{ ...first, type: "response.content_part.done", part: { type: "reasoning_text", text: "not an answer" } },
		{ ...first, type: "response.output_text.done", text: "conflicting snapshot" },
		completed,
		completed,
		{ ...first, content_index: 1, ...refused },
		completed,
		{ type: "response.output_item.done", output_index: 0, item },
		terminal(),
	]);
	const deltas: string[] = [];
	for await (const event of source) if (event.type === "text_delta") deltas.push(event.delta);
	expect(deltas).toEqual(["Res", "ult: ", "Declined"]);
	expect(await source.result()).toMatchObject({ stopReason: "stop", content: [{ text: "Result: Declined" }] });
});

test("a sparse output item keeps text already delivered by deltas", async () => {
	const item = { type: "message", id: "msg", role: "assistant", content: [] };
	const result = await run([
		{ type: "response.output_item.added", output_index: 0, item },
		{ type: "response.output_text.delta", output_index: 0, delta: "complete answer" },
		{ type: "response.output_item.done", output_index: 0, item },
		terminal(),
	]).result();
	expect(result.content).toMatchObject([{ type: "text", text: "complete answer" }]);
});

test.each([false, true])("grammar tool input streams append-only JSON with initial input %s", async (seeded) => {
	const initial = seeded ? 'begin "quoted"' : "",
		suffix = "\n界🙂\\end";
	const item = {
		type: "custom_tool_call",
		id: "ct_1",
		call_id: "call_1",
		name: "source",
		input: initial,
		namespace: "workspace",
	};
	const response = run([
		{ type: "response.output_item.added", output_index: 0, item },
		{ type: "response.custom_tool_call_input.delta", output_index: 0, delta: suffix.slice(0, 3) },
		{ type: "response.custom_tool_call_input.delta", output_index: 0, delta: suffix.slice(3) },
		{ type: "response.custom_tool_call_input.done", output_index: 0, input: initial + suffix },
		{ type: "response.output_item.done", output_index: 0, item: { ...item, input: initial + suffix } },
		terminal(),
	]);
	const events: AssistantMessageEvent[] = [];
	for await (const event of response) events.push(event);
	const result = await response.result();
	expect(result).toMatchObject({
		stopReason: "toolUse",
		content: [
			{
				type: "toolCall",
				id: "call_1|ct_1",
				name: "source",
				namespace: "workspace",
				arguments: { source: initial + suffix },
			},
		],
	});
	const json = events
		.filter((event) => event.type === "toolcall_delta")
		.map((event) => event.delta)
		.join("");
	expect(JSON.parse(json)).toEqual({ source: initial + suffix });
	expect(events.map((event) => event.type)).toEqual([
		"start",
		"toolcall_start",
		"toolcall_delta",
		"toolcall_delta",
		"toolcall_delta",
		"toolcall_end",
		"done",
	]);
});

test("an empty custom tool input is closed into an empty string even without delta events", async () => {
	const item = { type: "custom_tool_call", id: "ct_empty", call_id: "call_empty", name: "unknown", input: "" };
	const result = await run([{ type: "response.output_item.done", output_index: 0, item }, terminal()]).result();
	expect(result).toMatchObject({ stopReason: "toolUse", content: [{ type: "toolCall", arguments: { input: "" } }] });
});

test("a provider cannot rewrite grammar input when completing its streamed call", async () => {
	const item = { type: "custom_tool_call", id: "ct_bad", call_id: "call_bad", name: "source", input: "before" };
	const result = await run([
		{ type: "response.output_item.added", output_index: 0, item },
		{ type: "response.custom_tool_call_input.done", output_index: 0, input: "after" },
		terminal(),
	]).result();
	expect(result).toMatchObject({ stopReason: "error", errorMessage: expect.stringContaining("non-monotonically") });
});

test("function-call completion backfills arguments and preserves a late namespace", async () => {
	const item = { type: "function_call", id: "fc_1", call_id: "call_1", name: "calculate", arguments: '{"count":' };
	const response = run([
		{ type: "response.output_item.added", output_index: 2, item },
		{ type: "response.custom_tool_call_input.delta", output_index: 2, delta: "ignored" },
		{ type: "response.function_call_arguments.done", output_index: 2, arguments: '{"count":3}' },
		{
			type: "response.output_item.done",
			output_index: 2,
			item: { ...item, arguments: '{"count":3}', namespace: "math" },
		},
		terminal(),
	]);
	const result = await response.result();
	expect(result).toMatchObject({
		stopReason: "toolUse",
		content: [{ type: "toolCall", id: "call_1|fc_1", namespace: "math", arguments: { count: 3 } }],
	});
});

test("a summary can arrive in the completion events before the output item closes", async () => {
	const item = { type: "reasoning", id: "r", summary: [] };
	const response = run([
		{ type: "response.output_item.added", output_index: 0, item },
		{ type: "response.reasoning_summary_text.done", output_index: 0, summary_index: 0, text: "First" },
		{ type: "response.reasoning_summary_part.done", output_index: 0, summary_index: 0, part: { text: "First" } },
		{ type: "response.reasoning_summary_text.delta", output_index: 0, summary_index: 1, delta: "Sec" },
		{ type: "response.reasoning_summary_part.done", output_index: 0, summary_index: 1, part: { text: "Second" } },
		{
			type: "response.output_item.done",
			output_index: 0,
			item: { ...item, summary: [{ text: "First" }, { text: "Second" }] },
		},
		terminal("completed"),
	]);
	let streamed = "";
	for await (const event of response) {
		if (event.type === "thinking_delta") streamed += event.delta;
		if (event.type === "thinking_end") break;
	}
	expect(streamed.trim()).toBe("First\n\nSecond");
});

test("reasoning text and refusal deltas are finalized from their complete provider items", async () => {
	const reasoning = {
		type: "reasoning",
		id: "reason_1",
		summary: [],
		content: [{ type: "reasoning_text", text: "final analysis" }],
	};
	const message = {
		type: "message",
		id: "message_1",
		role: "assistant",
		status: "completed",
		phase: "final_answer",
		content: [{ type: "refusal", refusal: "Unable to help" }],
	};
	const response = run([
		{ type: "response.reasoning_text.delta", output_index: 9, delta: "unattached" },
		{ type: "response.output_item.added", output_index: 0, item: reasoning },
		{ type: "response.reasoning_summary_text.delta", output_index: 0, delta: "analysis" },
		{ type: "response.reasoning_summary_part.done", output_index: 0 },
		{ type: "response.reasoning_text.delta", output_index: 0, delta: "more" },
		{ type: "response.output_item.done", output_index: 0, item: reasoning },
		{ type: "response.output_item.added", output_index: 1, item: { ...message, content: [] } },
		{ type: "response.refusal.delta", output_index: 1, delta: "Unable" },
		{ type: "response.output_item.done", output_index: 1, item: message },
		terminal("completed", {
			output: [
				{ ...reasoning, encrypted_content: "opaque-state" },
				{ type: "reasoning", id: "not-opened", encrypted_content: "other" },
			],
		}),
	]);
	const events: AssistantMessageEvent[] = [];
	for await (const event of response) events.push(event);
	expect((await response.result()).content).toEqual([
		{
			type: "thinking",
			thinking: "final analysis",
			thinkingSignature: JSON.stringify({ ...reasoning, encrypted_content: "opaque-state" }),
		},
		{
			type: "text",
			text: "Unable to help",
			textSignature: JSON.stringify({ v: 1, id: "message_1", phase: "final_answer" }),
		},
	]);
	expect(events.filter((event) => event.type === "thinking_delta").map((event) => event.delta)).toEqual([
		"analysis",
		"\n\n",
		"more",
	]);
});

test.each(["failed", "cancelled", "queued", "in_progress", "unexpected-status"])(
	"terminal provider status %s is reported without inventing an answer",
	async (status) => {
		const result = await run([terminal(status)]).result();
		expect(result.content).toEqual([]);
		expect(result.stopReason).toBe(status === "queued" || status === "in_progress" ? "stop" : "error");
		if (status === "unexpected-status") expect(result.errorMessage).toContain("Unhandled stop reason");
	},
);

test("token exhaustion remains length-limited and cache counts never make input negative", async () => {
	const result = await run([
		terminal("incomplete", {
			incomplete_details: { reason: "max_output_tokens" },
			usage: {
				input_tokens: 4,
				output_tokens: 9,
				total_tokens: 13,
				input_tokens_details: { cached_tokens: 8, cache_write_tokens: 2 },
			},
		}),
	]).result();
	expect(result).toMatchObject({
		stopReason: "length",
		rawStopReason: "incomplete.max_output_tokens",
		usage: { input: 0, cacheRead: 8, cacheWrite: 2, output: 9 },
	});
});

test("negative Responses counts do not produce negative charges or understate a missing total", async () => {
	const result = await run([
		terminal("completed", {
			usage: {
				input_tokens: 25,
				output_tokens: -4,
				input_tokens_details: { cached_tokens: -8 },
				output_tokens_details: { reasoning_tokens: -1 },
			},
		}),
	]).result();
	expect(result.usage).toMatchObject({ input: 25, output: 0, cacheRead: 0, reasoning: 0, totalTokens: 25 });
	expect(result.usage.cost.total).toBeCloseTo(0.000025, 12);
});

test("missing prompt totals still count cache reads and writes", async () => {
	const result = await run([
		terminal("completed", {
			usage: { output_tokens: 3, input_tokens_details: { cached_tokens: 8, cache_write_tokens: 2 } },
		}),
	]).result();
	expect(result.usage).toMatchObject({ input: 0, cacheRead: 8, cacheWrite: 2, output: 3, totalTokens: 13 });
});

test("numeric cache-write strings preserve context size and price tier", async () => {
	const tier = { inputTokensAbove: 20, input: 10, output: 20, cacheRead: 5, cacheWrite: 10 };
	const event = terminal("completed", {
		usage: { input_tokens: 10, input_tokens_details: { cache_write_tokens: "3" } },
	});
	const result = await stream({ ...model, cost: { ...model.cost, tiers: [tier] } }, context, {
		apiKey: "offline",
		fetch: async () =>
			new Response(`data: ${JSON.stringify(event)}\n\n`, { headers: { "content-type": "text/event-stream" } }),
	}).result();
	expect(result.usage).toMatchObject({ input: 7, cacheWrite: 3 });
	expect(isContextOverflow(result, 20)).toBe(false);
	expect(calculateContextTokens(result.usage)).toBe(10);
	expect(result.usage.cost.total).toBeCloseTo(0.00001, 12);
});

test.each([
	[{ error: { code: "unavailable", message: "Try later" } }, "unavailable: Try later"],
	[{ incomplete_details: { reason: "capacity" } }, "incomplete: capacity"],
	[{}, "Unknown error (no error details in response)"],
] as const)("failed provider events preserve their available detail: %j", async (details, expected) => {
	const result = await run([{ type: "response.failed", response: { status: "failed", ...details } }]).result();
	expect(result).toMatchObject({ stopReason: "error", rawStopReason: "failed", errorMessage: expected });
});

test("completed responses reject unfinished tools and ignore unrelated output types", async () => {
	const result = await run([
		{
			type: "response.output_item.added",
			output_index: 0,
			item: { type: "web_search_call", id: "search", status: "in_progress" },
		},
		{
			type: "response.output_item.added",
			output_index: 1,
			item: { type: "function_call", id: "fc_missing", call_id: "call_missing", name: "missing", arguments: "" },
		},
		terminal(),
	]).result();
	expect(result).toMatchObject({
		stopReason: "error",
		errorMessage: expect.stringContaining("unfinished tool call: missing"),
		content: [{ type: "toolCall", name: "missing" }],
	});
});

test("a token limit closes every active block and keeps the unfinished input for inspection", async () => {
	const output = run([
		{ type: "response.output_item.added", output_index: 0, item: { type: "reasoning", id: "summary" } },
		{ type: "response.reasoning_summary_text.delta", output_index: 0, delta: "Checking" },
		{ type: "response.output_item.added", output_index: 1, item: { type: "message", id: "answer" } },
		{ type: "response.output_text.delta", output_index: 1, delta: "Draft" },
		{
			type: "response.output_item.added",
			output_index: 2,
			item: { type: "function_call", id: "json", call_id: "read", name: "read", arguments: '{"path":"draft"}' },
		},
		{
			type: "response.output_item.added",
			output_index: 3,
			item: { type: "custom_tool_call", id: "custom", call_id: "save", name: "source", input: "hello" },
		},
		{
			type: "response.incomplete",
			response: { status: "incomplete", incomplete_details: { reason: "max_output_tokens" } },
		},
	]);
	const ends = [];
	for await (const event of output) {
		if ("contentIndex" in event && event.type.endsWith("_end")) ends.push([event.type, event.contentIndex]);
	}
	expect(ends).toEqual([
		["thinking_end", 0],
		["text_end", 1],
		["toolcall_end", 2],
		["toolcall_end", 3],
	]);
	expect(await output.result()).toMatchObject({
		stopReason: "length",
		content: [
			{ thinking: "Checking" },
			{ text: "Draft" },
			{ arguments: { path: "draft" } },
			{ arguments: { source: "hello" } },
		],
	});
});

test("terminal frames retain a provider's failure message even on a completion event", async () => {
	const failure = await run([terminal("failed", { error: { message: "No capacity" } })]).result();
	expect(failure).toMatchObject({ stopReason: "error", rawStopReason: "failed", errorMessage: "No capacity" });
	const missing = await run([{ type: "response.failed" }]).result();
	expect(missing).toMatchObject({ stopReason: "error", errorMessage: expect.stringContaining("no error details") });
	const legacy = await run([{ type: "response.completed", response: { id: "legacy" } }]).result();
	expect(legacy).toMatchObject({ stopReason: "stop", responseId: "legacy" });
	expect(legacy.rawStopReason).toBeUndefined();
});
test("summary parts can arrive without deltas and empty or repeated final text contributes no extra separator", async () => {
	const item = { type: "reasoning", id: "r", summary: [] };
	const source = run([
		{ type: "response.output_item.added", output_index: 0, item },
		{ type: "response.reasoning_summary_part.done", output_index: 0, part: { text: "" } },
		{ type: "response.reasoning_summary_text.done", output_index: 0, text: "Checked" },
		{ type: "response.reasoning_summary_text.done", output_index: 0, text: "Checked" },
		{ type: "response.reasoning_summary_part.done", output_index: 0, part: { text: "Checked" } },
		{ type: "response.reasoning_summary_part.done", output_index: 0, part: { text: "Ready" } },
		{
			type: "response.output_item.done",
			output_index: 0,
			item: { ...item, summary: ["Checked", "Ready"].map((text) => ({ type: "summary_text", text })) },
		},
		terminal(),
	]);
	const deltas: string[] = [];
	for await (const event of source) if (event.type === "thinking_delta") deltas.push(event.delta);
	expect(deltas).toEqual(["Checked", "\n\n", "Ready\n\n"]);
	expect(await source.result()).toMatchObject({
		stopReason: "stop",
		content: [{ type: "thinking", thinking: "Checked\n\nReady" }],
	});
});
test("a disabled reasoning level on a direct request omits both the effort and encrypted output", async () => {
	let sent: unknown;
	const result = await stream({ ...model, thinkingLevelMap: { high: null } }, context, {
		apiKey: "fixture",
		reasoningEffort: "high",
		fetch: async (_url, init) => {
			sent = JSON.parse(String(init?.body));
			return new Response(
				'data: {"type":"response.completed","response":{"id":"result","status":"completed"}}\n\n',
				{ headers: { "content-type": "text/event-stream" } },
			);
		},
	}).result();
	expect(result.stopReason).toBe("stop");
	expect(sent).not.toHaveProperty("reasoning");
	expect(sent).not.toHaveProperty("include");
});
