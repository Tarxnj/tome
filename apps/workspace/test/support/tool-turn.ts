import { randomUUID } from "node:crypto";
import { contentText, fauxAssistantMessage, fauxToolCall, type ToolResultMessage } from "@tome/ai";
import { vi } from "vitest";
import type { useChatHost } from "./chat-host.js";

type Host = Awaited<ReturnType<ReturnType<typeof useChatHost>["start"]>>;

/** Capture what the next model call actually receives, including permission failures. */
export async function toolTurn(
	{ live, faux }: Host,
	channelId: string,
	name: string,
	args: Parameters<typeof fauxToolCall>[1],
	timeout = 8_000,
) {
	const id = randomUUID();
	let result: ToolResultMessage | undefined;
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall(name, args, { id })], { stopReason: "toolUse" }),
		(ctx) => {
			result = ctx.messages.findLast(
				(m): m is ToolResultMessage => m.role === "toolResult" && m.toolCallId === id && m.toolName === name,
			);
			return fauxAssistantMessage("Checked.");
		},
	]);
	await live.runtime.sendMessage(channelId, { content: `Try ${name}` });
	return vi.waitFor(
		async () => {
			if (!result || (await live.runtime.isChannelRunning(channelId))) throw new Error(`Waiting for ${name}`);
			return { ...result, text: contentText(result.content) };
		},
		{ timeout },
	);
}
