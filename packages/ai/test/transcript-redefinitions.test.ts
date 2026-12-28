import { expect, test } from "vitest";
import { Type } from "typebox";
import type { Message, Tool } from "../src/types.ts";
import {
	getCurrentTools,
	getCurrentSystemMessage,
	collapseSystemMessages,
	normalizeContext,
	getCurrentSystemPrompt,
	getDeclaredTools,
	getToolStateChanges,
	hasNonAdditiveToolChanges,
	hasToolRedefinitions,
} from "../src/utils/transcript.ts";
import { ToolCallArgumentsStream } from "../src/utils/streaming-json.ts";

const tool: Tool = { name: "inspect", description: "Inspect", parameters: Type.Object({ path: Type.String() }) };
test.each([false, true])(
	"tool history distinguishes identical redeclarations from changed definitions %s",
	(changed) => {
		const next = { ...tool, description: changed ? "Inspect with context" : tool.description };
		const messages: Message[] = [
			{ role: "system", content: "Instructions", toolsAdded: [tool], timestamp: 0 },
			{ role: "user", content: "Work", timestamp: 1 },
			{ role: "system", content: "Updated", toolsAdded: [next], timestamp: 2 },
		];
		expect(hasToolRedefinitions(messages)).toBe(changed);
		expect(hasNonAdditiveToolChanges(messages)).toBe(true);
		expect(getCurrentTools(messages)).toEqual([next]);
		expect(getDeclaredTools(messages)).toEqual([next]);
		expect(getToolStateChanges([tool], [next])).toEqual(
			changed ? { toolsAdded: [next], toolsRemoved: [{ name: "inspect" }] } : { toolsAdded: [], toolsRemoved: [] },
		);
	},
);

test("removing a tool changes the available set without erasing its historical declaration", () => {
	const messages: Message[] = [
		{ role: "system", content: "", toolsAdded: [tool], timestamp: 0 },
		{ role: "system", content: "", toolsRemoved: [{ name: tool.name }], timestamp: 1 },
	];
	expect(getCurrentTools(messages)).toEqual([]);
	expect(getDeclaredTools(messages)).toEqual([tool]);
	expect(hasToolRedefinitions(messages)).toBe(false);
	expect(hasNonAdditiveToolChanges(messages)).toBe(true);
});

test("streamed arguments retain the exact source text through appends and full replacements", () => {
	const stream = new ToolCallArgumentsStream();
	expect(stream.text).toBe("");
	stream.append('{"label":"a');
	stream.append('b"}');
	expect(stream.text).toBe('{"label":"ab"}');
	expect(stream.finish()).toEqual({ arguments: { label: "ab" } });
	stream.replace('{ "next": true }');
	expect(stream.text).toBe('{ "next": true }');
	expect(stream.finish()).toEqual({ arguments: { next: true } });
});

test("folds tool removal, re-addition and section replacement in message order", () => {
	const other = { ...tool, name: "find" };
	const newest = { ...tool, description: "Read details" };
	const history: Message[] = [
		{
			role: "system",
			content: "First",
			timestamp: 5,
			toolsAdded: [tool, other],
			sections: { origin: "here", old: "remove" },
		},
		{ role: "system", content: "", timestamp: 6, toolsRemoved: [{ name: tool.name }], sections: { old: null } },
		{ role: "system", content: "Last", timestamp: 7, toolsAdded: [newest], sections: { origin: "there" } },
	];
	expect(getCurrentSystemMessage(history)).toEqual({
		role: "system",
		timestamp: 5,
		content: "First\n\nLast",
		sections: { origin: "there" },
		toolsAdded: [other, newest],
	});
	expect(getDeclaredTools(history)).toEqual([newest, other]);
});

test("provider prompts preserve the user's section order even when a key looks like an integer", () => {
	const messages: Message[] = [
		{ role: "system", content: "intro", sections: { first: "A" }, timestamp: 0 },
		{ role: "system", content: "", sections: { 3: "B" }, timestamp: 1 },
		{ role: "system", content: "", sections: { 1: "C" }, timestamp: 2 },
		{ role: "system", content: "", sections: { 3: "B2" }, timestamp: 3 },
	];
	const expected = "intro\n\nA\n\nB2\n\nC";
	expect(getCurrentSystemPrompt(messages)).toBe(expected);
	const folded = collapseSystemMessages(normalizeContext({ messages }));
	expect(getCurrentSystemPrompt(folded.messages)).toBe(expected);
	expect(getCurrentSystemMessage(messages)?.sections).toEqual({ first: "A", 3: "B2", 1: "C" });
	expect(
		getCurrentSystemPrompt([
			...messages,
			{ role: "system", content: "", sections: { 1: null, 3: null }, timestamp: 4 },
		]),
	).toBe("intro\n\nA");
});

test("reports no tool changes when a caller reuses a declaration", () => {
	expect(getToolStateChanges([tool], [tool])).toEqual({ toolsAdded: [], toolsRemoved: [] });
});
test("rejects transcript input with a non-array message collection", () => {
	const malformed = JSON.parse('{"messages":{}}');
	expect(() => normalizeContext(malformed)).toThrow("Expected a normalized transcript");
});
