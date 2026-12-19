import { readSchema, trySchema } from "../../src/contracts/schema-validation.ts";
import { describe, expect, it } from "vitest";
import { ServerEventSchema, type ServerEvent } from "../../src/contracts/workspace-events.ts";

describe("server events", () => {
	it("reads text and tool events from the wire while accepting newer fields", () => {
		const text = { type: "stream.text_delta", channelId: "chat", runId: "run", delta: "hello" } satisfies ServerEvent;
		expect(readSchema(ServerEventSchema, { ...text, newField: 1 })).toMatchObject(text);
		const tool = {
			type: "stream.tool_start",
			channelId: "chat",
			runId: "run",
			toolCall: {
				id: "one",
				name: "search",
				arguments: { query: "hello" },
				status: "running",
				executionStarted: true,
			},
		} satisfies ServerEvent;
		expect(readSchema(ServerEventSchema, tool)).toEqual(tool);
	});

	it("rejects malformed frames before their values can enter the chat cache", () => {
		for (const frame of [
			null,
			{ type: "future.event" },
			{ type: "stream.text_delta", channelId: "chat", runId: "run", delta: 7 },
			{ type: "stream.tool_start", channelId: "chat", runId: "run", toolCall: { name: "search" } },
			{ type: "approval.pending", approval: { id: "incomplete" } },
			{ type: "channel.updated", channel: { id: "incomplete" } },
		]) {
			expect(trySchema(ServerEventSchema, frame).success).toBe(false);
		}
	});
});
