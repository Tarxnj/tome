import { expect, it } from "vitest";
import type { ChannelDetail, TranscriptMessage, TranscriptToolCall } from "@tome/shared";
import { mergeLiveReply } from "../web/live-reply.js";

it.each(["", "Reading the note."])("keeps recent progress without repeating a committed thought and %j", (text) => {
	const call: TranscriptToolCall = { id: "lookup", name: "read", arguments: { path: "note" }, status: "running" };
	const stream: ChannelDetail["streaming"] = {
		runId: "run",
		active: true,
		text: "",
		thinking: "",
		toolCalls: [call],
	};
	const assistant: TranscriptMessage = {
		id: "answer",
		role: "assistant",
		createdAt: "now",
		content: text,
		thinking: "Check the note",
		toolCalls: [call],
	};
	const progress = { ...call, result: "New output" };
	const live = { ...stream, text, thinking: "Check the note", toolCalls: [progress] };
	const snapshot = { messages: [assistant], streaming: stream };
	const before = { messages: [], streaming: stream };
	expect(mergeLiveReply(snapshot, before, live)).toMatchObject({ text: "", thinking: "", toolCalls: [progress] });
	const summary: TranscriptMessage = {
		id: "summary",
		isCompaction: true,
		role: "assistant",
		createdAt: "now",
		content: "Summary.",
	};
	expect(mergeLiveReply({ messages: [assistant, summary], streaming: stream }, before, live)).toMatchObject({
		text: "",
		thinking: "",
		toolCalls: [progress],
	});
	const next = { ...live, runId: "another" };
	expect(mergeLiveReply(snapshot, before, next)).toEqual(next);
	const finished = { ...assistant, toolCalls: [{ ...call, status: "done" as const }] };
	const turnStart = { ...stream, toolCalls: [] };
	expect(
		mergeLiveReply({ messages: [finished], streaming: turnStart }, { messages: [], streaming: turnStart }, live),
	).toEqual(live);
});

it("keeps a subsequent run even when a completed refresh has matching text and no run ID", () => {
	const idle = { runId: null, active: false, text: "", thinking: "", toolCalls: [] };
	const before = { messages: [], streaming: { ...idle, runId: "first", active: true } };
	const live = { ...idle, active: true, text: "Ready", runId: "second" };
	const last: TranscriptMessage = { id: "saved", role: "assistant", content: "Ready", createdAt: "now" };
	expect(mergeLiveReply({ messages: [last], streaming: idle }, before, live)).toEqual(live);
});

it("keeps a retry delta that matches a failed draft or a concurrent summary", () => {
	const streaming = { runId: "same", active: true, text: "", thinking: "", toolCalls: [] };
	const before = { messages: [], streaming };
	const live = { ...streaming, text: "Hello" };
	const answer: TranscriptMessage = { id: "saved", role: "assistant", content: "Hello again.", createdAt: "now" };
	const summary = { ...answer, id: "summary", isCompaction: true };
	for (const update of [{ stopReason: "error" }, { stopReason: "aborted" }, { errorMessage: "Failed" }] as const) {
		const snapshot = { messages: [{ ...answer, ...update }], streaming };
		expect(mergeLiveReply(snapshot, before, live)).toEqual(live);
	}
	expect(mergeLiveReply({ messages: [summary], streaming }, before, live)).toEqual(live);
	const prior = { messages: [answer], streaming };
	expect(mergeLiveReply({ messages: [answer, summary], streaming }, prior, live)).toEqual(live);
	expect(mergeLiveReply({ messages: [answer, summary], streaming }, before, live)).toEqual(streaming);
});
