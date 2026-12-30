import { fauxAssistantMessage, fauxToolCall, type Message } from "@tome/ai";
import { expect, it } from "vitest";
import { conversationId, entryId } from "../src/conversations/record-ids.ts";
import { estimateContext, selectCut } from "../src/compaction/compaction-activities.ts";

const input: Message = { role: "user", content: "update", timestamp: 1 };
const call = fauxAssistantMessage(["a", "b"].map((id) => fauxToolCall("check", {}, { id })));
const answer = fauxAssistantMessage("done");
const result = (toolCallId: string): Message => ({
	role: "toolResult",
	toolName: "check",
	toolCallId,
	timestamp: 2,
	content: [],
	isError: false,
});
function cut(contributions: Message[][], budget: number) {
	return selectCut({ head: undefined, entries: [], contributions, messages: contributions.flat() }, budget);
}

it("keeps both tools with their results, including inputs arriving between results", () => {
	const rows = [[input], [call], [input], [result("a")], [input, result("b")]];
	expect(cut(rows, 1)).toBe(1);
	expect(cut([...rows, [input]], 4)).toBe(5);
	expect(cut([...rows, [answer]], 1000)).toBeUndefined();
});

it("only matches results within the same assistant turn", () => {
	expect(cut([[call], [input], [result("other")]], 1)).toBe(1);
	expect(cut([[call], [input, answer], [result("a")]], 1)).toBe(1);
	expect(cut([[input], [call], [input, result("a"), answer]], 1)).toBe(1);
});

it("visits a long stretch of inputs a bounded number of times", () => {
	let reads = 0;
	const contributions = Array.from({ length: 500 }, () => [input]);
	const rows = new Proxy(contributions, {
		get(target, key, receiver) {
			if (typeof key === "string" && /^\d+$/.test(key)) reads++;
			return Reflect.get(target, key, receiver);
		},
	});
	expect(cut(rows, 1)).toBe(499);
	expect(reads).toBeLessThan(10 * rows.length);
});

it("keeps a provider measurement only when the corrected message is outside the active summary", () => {
	const row = (seq: number) => ({
		id: entryId(seq),
		conversationId: conversationId(1),
		seq,
		kind: "note",
		timestamp: seq,
	});
	const head = { ...row(4), head: entryId(2) };
	const reply = { ...answer, usage: { ...answer.usage, totalTokens: 1500 } };
	const messages = [input, reply];
	function estimate(target: number) {
		const edit = { ...row(6), edits: [{ target: entryId(target), action: "omit" as const }] };
		return estimateContext(
			{ head, entries: [head, row(5), edit], contributions: [[input], [reply], []], messages },
			[],
		);
	}
	expect(estimate(1)).toBe(1500);
	expect(estimate(2)).toBeLessThan(1500);
	expect(estimate(4)).toBeLessThan(1500);
});

it("rejects missing contributions instead of treating a partial context as complete", () => {
	const entry = { id: entryId(1), conversationId: conversationId(1), seq: 1, kind: "note", timestamp: 1 };
	expect(() => estimateContext({ head: undefined, entries: [entry], messages: [], contributions: [] }, [])).toThrow(
		/one contribution/,
	);
	const rows = [[input], [call]];
	rows.length++;
	expect(() => cut(rows, 1)).toThrow(/contribution/);
	rows.push([input]);
	expect(() => cut(rows, 1)).toThrow(/contribution/);
});
