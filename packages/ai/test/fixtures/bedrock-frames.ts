import { EventStreamCodec } from "@smithy/core/event-streams";

export function bedrockFrames(events: readonly [string, unknown][]) {
	const codec = new EventStreamCodec(
		(bytes) => new TextDecoder().decode(bytes),
		(text) => new TextEncoder().encode(text),
	);
	return events.map(([type, value]) =>
		codec.encode({
			headers: {
				":message-type": { type: "string", value: "event" },
				":event-type": { type: "string", value: type },
				":content-type": { type: "string", value: "application/json" },
			},
			body: new TextEncoder().encode(JSON.stringify(value)),
		}),
	);
}

export function bedrockReplyFrames({ usage = false } = {}) {
	return bedrockFrames(
		Object.entries({
			messageStart: { role: "assistant" },
			contentBlockDelta: { contentBlockIndex: 0, delta: { text: "ready" } },
			contentBlockStop: { contentBlockIndex: 0 },
			messageStop: { stopReason: "end_turn" },
			...(usage && { metadata: { usage: { inputTokens: 2, outputTokens: 3, totalTokens: 5 } } }),
		}),
	);
}
