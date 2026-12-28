import Anthropic from "@anthropic-ai/sdk";
import type { MessageCreateParamsStreaming } from "@anthropic-ai/sdk/resources/beta/messages/messages.js";
import { registerSessionResourceCleanup } from "../../session-resources.ts";
import type { AssistantMessage, Model } from "../../types.ts";
import { appendAssistantMessageDiagnostic } from "../../utils/diagnostics.ts";
import { shortHash } from "../../utils/hash.ts";
import { anthropicReply } from "./request.ts";

type MessageParams = MessageCreateParamsStreaming;
export interface PendingThread {
	session: string;
	body: MessageParams;
}
interface Checkpoint {
	count: number;
	digest: string;
	reply: string;
}
const checkpoints = new Map<string, Checkpoint | "disabled">();
registerSessionResourceCleanup((session) => {
	if (session !== undefined) checkpoints.delete(session);
	else checkpoints.clear();
});

export function activeThreadSession(session: string | undefined): string | undefined {
	return session && checkpoints.get(session) !== "disabled" ? session : undefined;
}
export function withoutThreadBeta(full: MessageParams): MessageParams {
	const fallback = { ...full };
	const betas = full.betas?.filter((beta) => beta !== "message-threads-2026-08-12");
	if (betas?.length) fallback.betas = betas;
	else delete fallback.betas;
	return fallback;
}

function remember(session: string, value: Checkpoint | "disabled"): void {
	if (!session) return;
	checkpoints.delete(session);
	checkpoints.set(session, value);
	if (checkpoints.size > 10000) {
		for (const oldest of checkpoints.keys()) {
			checkpoints.delete(oldest);
			break;
		}
	}
}
function fingerprint(
	model: Model<"anthropic-messages">,
	body: MessageParams,
	messages: MessageParams["messages"],
): string {
	const settings = {
		provider: model.provider,
		url: model.baseUrl,
		model: body.model,
		system: body.system,
		tools: body.tools,
		thinking: body.thinking,
		output: body.output_config,
		choice: body.tool_choice,
		betas: body.betas,
		fallbacks: body.fallbacks,
	};
	// Only message blocks carry moving cache markers. Tool inputs can use the same field names.
	const history = messages.map(({ content, ...message }) => ({
		...message,
		content:
			typeof content === "string"
				? [{ type: "text", text: content }]
				: content?.map((block) => ("cache_control" in block ? { ...block, cache_control: undefined } : block)),
	}));
	return shortHash(JSON.stringify(settings) + JSON.stringify(history));
}
export function prepareAnthropicThread(
	session: string,
	model: Model<"anthropic-messages">,
	body: MessageParams,
): PendingThread | undefined {
	if (!session) return;
	const prior = checkpoints.get(session);
	if (prior === "disabled") return;
	if (
		!prior ||
		body.messages.length <= prior.count ||
		fingerprint(model, body, body.messages.slice(0, prior.count)) !== prior.digest
	)
		return { session, body: { ...body, thread: { type: "create" } } };
	// Reserve the one permitted continuation before another request can select it.
	checkpoints.delete(session);
	const { system: _system, tools: _tools, ...rest } = body;
	return {
		session,
		body: {
			...rest,
			messages: body.messages.slice(prior.count),
			thread: { type: "continue", previous_message_id: prior.reply },
		},
	};
}
function errorCode(error: unknown): string | undefined {
	let part: unknown = error;
	for (const key of ["error", "details", "error_code"]) {
		if (part === null || part === undefined) return;
		part = Reflect.get(Object(part), key);
	}
	return typeof part === "string" ? part : undefined;
}
const rejectedThreadField =
	/^(?:400\s+)?(?:message[ _-])?threads?\b:?\s+(?:(?:is|are) )?(?:unsupported|not supported|(?:extra inputs are )?not permitted)\b/i;
export async function sendAnthropicThread(
	prepared: PendingThread,
	full: MessageParams,
	send: (body: MessageParams) => Promise<Response>,
	output: AssistantMessage,
	signal?: AbortSignal,
): Promise<{ response: Response; thread?: PendingThread }> {
	try {
		return { response: await send(prepared.body), thread: prepared };
	} catch (error) {
		if (signal?.aborted || !(error instanceof Anthropic.APIError)) throw error;
		const code = errorCode(error.error);
		const retry =
			code !== undefined &&
			[
				"thread_not_found",
				"thread_already_continued",
				"thread_continue_in_flight",
				"thread_fingerprint_mismatch",
			].includes(code);
		const message = typeof error.apiMessage === "string" ? error.apiMessage : error.message;
		const unsupported =
			code === "thread_unsupported_request" ||
			(code === undefined && error.status === 400 && rejectedThreadField.test(message.trim()));
		if (!retry && !unsupported) throw error;
		appendAssistantMessageDiagnostic(output, {
			type: "anthropic_thread_fallback",
			timestamp: Date.now(),
			error: { message: error.message },
			details: { reason: code ?? String(error.status) },
		});
		if (retry) {
			const thread: PendingThread = { session: prepared.session, body: { ...full, thread: { type: "create" } } };
			return { response: await send(thread.body), thread };
		}
		const response = await send(withoutThreadBeta(full));
		remember(prepared.session, "disabled");
		return { response };
	}
}
export function recordAnthropicThread(
	thread: PendingThread,
	model: Model<"anthropic-messages">,
	full: MessageParams,
	reply: AssistantMessage,
	oauth: boolean,
): void {
	if (reply.responseId === undefined || reply.responseModel !== undefined) return;
	const messages = [...full.messages, ...anthropicReply(model, reply, oauth)];
	remember(thread.session, {
		count: messages.length,
		digest: fingerprint(model, full, messages),
		reply: reply.responseId,
	});
}
