import { type Static, Type } from "typebox";
import { AssistantEntry, CompactionEntry, type Conversation, entryId, ToolResultEntry, UserEntry } from "@tome/agent";
import type { AssistantMessage, TextContent, ToolResultMessage, Message } from "@tome/ai";
import {
	trySchema,
	type AttachmentSummary,
	type TranscriptMessage,
	type TranscriptPage,
	type TranscriptToolCall,
	TranscriptToolCallSchema,
} from "@tome/shared";
import { HttpError } from "../../../src/http/http-body.js";
import type { TomeDb } from "../../../src/storage/database.js";

export function visibleThinking(content: AssistantMessage["content"]): string {
	return content
		.flatMap((block) =>
			block.type === "thinking" && !block.redacted && block.thinking.trim() ? [block.thinking.trim()] : [],
		)
		.join("\n");
}

export function extractTextFromToolOutput(output: ToolResultMessage["content"] | undefined): string {
	if (!output) return "";
	if (typeof output === "string") return output;
	return output
		.map((part) => (part.type === "text" ? part.text : `[${part.type}]`))
		.join("\n")
		.trim();
}

const ScriptStep = Type.Object({
	id: Type.Integer(),
	name: Type.String(),
	status: Type.Enum(["ok", "error", "cancelled"]),
	args: Type.Optional(Type.String()),
	outputPreview: Type.Optional(Type.String({ maxLength: 500 })),
	error: Type.Optional(Type.String()),
	durationMs: Type.Optional(Type.Number()),
	details: TranscriptToolCallSchema.properties.details,
	subject: TranscriptToolCallSchema.properties.subject,
});

function stepArguments(step: Static<typeof ScriptStep>) {
	const preview = step.args;
	const path = step.details?.path ?? step.subject?.path;
	const file =
		(step.name === "write" || step.name === "edit") && step.status === "ok" && typeof path === "string"
			? { path }
			: {};
	const subject = step.subject && file.path ? { ...step.subject, path: file.path } : step.subject;
	if (!preview) return { arguments: file, ...(subject && { subject }) };
	try {
		const args = trySchema(TranscriptToolCallSchema.properties.arguments, JSON.parse(preview));
		if (args.success) return { arguments: { ...args.data, ...file }, ...(subject && { subject }) };
	} catch {
		// The script journal caps the argument preview and can end mid-value.
	}
	return { arguments: file, argumentPreview: preview, ...(subject && { subject }) };
}

export function messageText(message: Message | undefined): string {
	const content = message?.content;
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	return content
		.filter((block): block is TextContent => block.type === "text")
		.map((block) => block.text)
		.join("\n");
}

export async function forkBoundary(conv: Conversation, at?: number) {
	if (at === undefined) return (await conv.entries({ order: "descending" }, 1)).items[0]?.id;
	const query = { minEntryId: entryId(at) };
	const page = await conv.entries(query, 1);
	const target = page.items[0];
	if (target?.id !== at) throw new HttpError(400, "Conversation entry not found.");
	const message = target.model?.[0];
	if (page.next === undefined || !AssistantEntry.is(target) || message?.role !== "assistant") return target.id;

	const calls = new Set(message.content.flatMap((block) => (block.type === "toolCall" ? [block.id] : [])));
	if (!calls.size) return target.id;
	let boundary = target.id;
	for (const entry of (await conv.entries(query, calls.size, page.next)).items) {
		const result = entry.model?.[0];
		if (!ToolResultEntry.is(entry) || result?.role !== "toolResult" || !calls.delete(result.toolCallId)) break;
		boundary = entry.id;
	}
	return boundary;
}

export async function buildTranscript(
	db: TomeDb,
	conv: Conversation,
	channelId: string,
	history: "recent" | "transfer" | "page" | { through: number } = "recent",
): Promise<TranscriptPage> {
	const query = {
		order: "descending" as const,
		...(typeof history === "object" && { maxEntryId: entryId(history.through) }),
	};
	const limit = history === "recent" || history === "transfer" ? 500 : 80;
	let page = await conv.entries(query, history === "transfer" ? limit : limit + 1);
	const ordered = [...page.items];
	let earlierThrough: number | undefined;
	if (history === "transfer") {
		while (page.next !== undefined) {
			if (ordered.length >= 5000) throw new HttpError(413, "Transfers support up to 5,000 stored entries.");
			page = await conv.entries(query, limit, page.next);
			ordered.push(...page.items);
		}
	} else if (ordered.length > limit) {
		// Keep the first excluded entry as a stable cursor. Keep tool results with their call.
		while (true) {
			const cut =
				ordered.findLastIndex((entry, index) => index < ordered.length - 1 && !ToolResultEntry.is(entry)) + 1;
			if (cut) {
				earlierThrough = ordered[cut]?.id;
				ordered.length = cut;
				break;
			}
			if (page.next === undefined) break;
			page = await conv.entries(query, limit, page.next);
			ordered.push(...page.items);
		}
	}
	ordered.reverse();
	const approvals = await db.listApprovals({ channelId, status: "all" });
	const deniedCallIds = new Set(
		approvals.filter((a) => a.status === "deny" || a.status === "cancelled").map((a) => a.toolCallId),
	);

	const messages: TranscriptMessage[] = [];
	const toolCallById = new Map<string, { tc: TranscriptToolCall; message: TranscriptMessage }>();

	for (const entry of ordered) {
		const createdAt = new Date(entry.timestamp).toISOString();

		if (CompactionEntry.is(entry)) {
			const summary =
				messageText(entry.model?.[0]).trim() ||
				"Earlier conversation context was compacted into a handover summary.";
			messages.push({
				id: `entry-${entry.id}`,
				role: "assistant",
				content: summary,
				isCompaction: true,
				forkEntryId: Number(entry.id),
				createdAt,
			});
			continue;
		}

		if (UserEntry.is(entry) || entry.kind === "workspace.user") {
			const data = (entry.data ?? {}) as {
				displayText?: string;
				guest?: TranscriptMessage["guest"];
				turns?: {
					role: "user" | "assistant";
					content: string;
					createdAt: string;
					attachments?: AttachmentSummary[];
				}[];
				skillSlug?: string;
				skillTitle?: string;
				attachments?: AttachmentSummary[];
			};
			if (data.turns?.length) {
				for (const [i, turn] of data.turns.entries())
					messages.push({
						...turn,
						id: `import-${entry.id}-${i}`,
						...(turn.attachments ? { attachments: turn.attachments.map((a) => ({ ...a, channelId })) } : {}),
					});
				continue;
			}
			const text = typeof data.displayText === "string" ? data.displayText : messageText(entry.model?.[0]);
			messages.push({
				id: `entry-${entry.id}`,
				role: "user",
				content: text,
				forkEntryId: Number(entry.id),
				...(data.guest ? { guest: data.guest } : {}),
				...(data.skillSlug
					? { skillSlug: data.skillSlug, ...(data.skillTitle !== undefined && { skillTitle: data.skillTitle }) }
					: {}),
				...(data.attachments ? { attachments: data.attachments } : {}),
				createdAt,
			});
			continue;
		}

		if (AssistantEntry.is(entry)) {
			const assistantMsg = entry.model?.[0] as AssistantMessage | undefined;
			if (!assistantMsg) continue;
			const textParts: string[] = [];
			const calls: TranscriptToolCall[] = [];

			const msg: TranscriptMessage = {
				id: `entry-${entry.id}`,
				role: "assistant",
				content: "",
				forkEntryId: Number(entry.id),
				...(assistantMsg.errorMessage ? { errorMessage: assistantMsg.errorMessage } : {}),
				...(assistantMsg.stopReason ? { stopReason: assistantMsg.stopReason } : {}),
				...(assistantMsg.usage
					? {
							usage: {
								input: assistantMsg.usage.input,
								cacheRead: assistantMsg.usage.cacheRead,
								cacheWrite: assistantMsg.usage.cacheWrite,
								output: assistantMsg.usage.output,
								totalTokens: assistantMsg.usage.totalTokens,
								cost: assistantMsg.usage.cost?.total ?? 0,
							},
						}
					: {}),
				createdAt,
			};

			for (const block of assistantMsg.content) {
				if (block.type === "text") {
					textParts.push(block.text);
				} else if (block.type === "toolCall") {
					const tc: TranscriptToolCall = {
						id: block.id,
						name: block.name,
						arguments: block.arguments ?? {},
						status: "running",
					};
					calls.push(tc);
					toolCallById.set(tc.id, { tc, message: msg });
				}
			}

			msg.content = textParts.join("").trim();
			const thinking = visibleThinking(assistantMsg.content);
			if (thinking) msg.thinking = thinking;
			if (calls.length > 0) msg.toolCalls = calls;
			messages.push(msg);
			continue;
		}

		if (ToolResultEntry.is(entry)) {
			const resultMsg = entry.model?.[0] as ToolResultMessage | undefined;
			if (!resultMsg) continue;
			const binding = toolCallById.get(resultMsg.toolCallId);
			if (binding) {
				const { tc: target, message } = binding;
				const text = extractTextFromToolOutput(resultMsg.content);
				target.result = text;
				target.isError = resultMsg.isError;
				target.status = deniedCallIds.has(resultMsg.toolCallId) ? "denied" : resultMsg.isError ? "error" : "done";
				const details =
					resultMsg.details ?? (entry.data && "details" in entry.data ? entry.data.details : undefined);
				const parsed = trySchema(TranscriptToolCallSchema.properties.details, details);
				if (parsed.success && parsed.data) target.details = parsed.data;
				if (target.name === "codemode" && Array.isArray(target.details?.calls)) {
					for (const row of target.details.calls) {
						const parsedStep = trySchema(ScriptStep, row);
						if (!parsedStep.success) continue;
						const step = parsedStep.data;
						message.toolCalls?.push({
							id: `${target.id}/c${step.id}`,
							parentCallId: target.id,
							name: step.name,
							...stepArguments(step),
							status: step.status === "ok" ? "done" : step.status,
							...(step.durationMs !== undefined && { durationMs: step.durationMs }),
							...((step.error ?? step.outputPreview) !== undefined && {
								result: step.error ?? step.outputPreview,
							}),
							isError: step.status === "error",
							...(step.details !== undefined && { details: step.details }),
						});
					}
				}
				message.forkEntryId = Math.max(message.forkEntryId ?? 0, Number(entry.id));
			}
		}
	}

	return { messages, ...(earlierThrough !== undefined && { earlierThrough }) };
}
