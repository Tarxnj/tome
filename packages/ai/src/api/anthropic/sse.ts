import { isRecord } from "../../internal/is-record.ts";
import type { BetaRawMessageStreamEvent } from "@anthropic-ai/sdk/resources/beta/messages/messages.js";
import { parseJsonWithRepair } from "../../utils/json-parse.ts";
import { readSseFrames } from "../../utils/sse.ts";

const eventTypes = new Set([
	"message_start",
	"message_delta",
	"message_stop",
	"content_block_start",
	"content_block_delta",
	"content_block_stop",
]);
export async function* anthropicEvents(
	response: Response,
	signal?: AbortSignal,
): AsyncGenerator<BetaRawMessageStreamEvent> {
	if (!response.body) throw new Error("Attempted to iterate over an Anthropic response with no body");
	let started = false;
	for await (const frame of readSseFrames(response.body, signal)) {
		if (frame.event === "error") throw new Error(frame.data);
		if (!eventTypes.has(frame.event ?? "")) continue;
		try {
			const parsed = parseJsonWithRepair<BetaRawMessageStreamEvent>(frame.data);
			if (!isRecord(parsed) || parsed.type !== frame.event) throw new Error(`Expected ${frame.event}`);
			if (parsed.type === "message_start") started = true;
			yield parsed;
			if (parsed.type === "message_stop") return;
		} catch (error) {
			throw new Error(
				`Could not parse Anthropic SSE event ${frame.event}: ${error instanceof Error ? error.message : String(error)}; data=${frame.data}; raw=${frame.raw.join("\\n")}`,
			);
		}
	}
	if (started) throw new Error("Anthropic stream ended before message_stop");
}
