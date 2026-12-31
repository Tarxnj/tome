import { extractTextFromToolOutput } from "../../tools/server/tool-output.js";
import { type Static, Type } from "typebox";
import {
	AssistantEntry,
	CompactionEntry,
	type Conversation,
	type EntryId,
	type EntryQuery,
	entryId,
	ToolResultEntry,
	UserEntry,
} from "@tome/agent";
import { type AssistantMessage, contentText, type Message } from "@tome/ai";
import {
	trySchema,
	TranscriptMessageSchema,
	type TranscriptMessage,
	type TranscriptPage,
	type TranscriptToolCall,
	TranscriptToolCallSchema,
} from "@tome/shared";
import { HttpError } from "@tome/kit/http";
import { isRecord } from "@tome/kit/json";
import type { TomeDb } from "../../../src/storage/database.js";
import type { LegacyApprovalCall } from "../../approvals/server/approval-store.js";

export function toolResultStatus(isError: boolean, diagnostics?: readonly { readonly code?: string }[]) {
	if (diagnostics?.some((item) => item?.code === "aborted")) return "cancelled";
	if (!isError && diagnostics?.some((item) => item?.code === "blocked")) return "denied";
	return isError ? "error" : "done";
}

export function visibleThinking(content: AssistantMessage["content"]): string {
	return content
		.flatMap((block) =>
			block.type === "thinking" && !block.redacted && block.thinking.trim() ? [block.thinking.trim()] : [],
		)
		.join("\n");
}

export const ImportedTurns = Type.Array(
	Type.Pick(TranscriptMessageSchema, ["role", "content", "createdAt", "attachments"]),
);
const { guest: Guest, attachments: Attachments } = TranscriptMessageSchema.properties;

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
	return message?.role === "assistant" ? contentText(content, "").trim() : contentText(content);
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
	const query: Omit<EntryQuery, "conversationId"> = {
		order: "descending",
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
	// A chosen remote continuation starts a fresh visible history. Older forks still stop at their own boundary.
	const choice = ordered.findIndex(
		(entry) =>
			entry.kind === "workspace.user" &&
			entry.head === entry.id &&
			isRecord(entry.data) &&
			entry.data.synced === true,
	);
	if (choice >= 0) {
		ordered.length = choice + 1;
		earlierThrough = undefined;
	}
	ordered.reverse();
	const legacy: { target: TranscriptToolCall; call: LegacyApprovalCall }[] = [];
	const messages: TranscriptMessage[] = [];
	const toolMessages = new Map<number, TranscriptMessage>();
	const toolCallById = new Map<string, { tc: TranscriptToolCall; message: TranscriptMessage; responseId: EntryId }>();

	for (const entry of ordered) {
		const createdAt = new Date(entry.timestamp).toISOString();

		if (CompactionEntry.is(entry)) {
			const text = messageText(entry.model?.[0]).trim();
			// The model receives a framed summary. Imported entries may already be plain text.
			const summary =
				/^The conversation history before this point was compacted into the following summary:\n\n<summary>\n([\s\S]*)\n<\/summary>$/.exec(
					text,
				)?.[1] ?? text;
			messages.push({
				id: `entry-${entry.id}`,
				role: "assistant",
				content: summary || "Earlier conversation context was compacted into a handover summary.",
				isCompaction: true,
				forkEntryId: Number(entry.id),
				createdAt,
			});
			continue;
		}

		if (UserEntry.is(entry) || entry.kind === "workspace.user") {
			const data = isRecord(entry.data) ? entry.data : {};
			const turns = data.turns ? trySchema(ImportedTurns, data.turns).data : undefined;
			if (turns?.length) {
				for (const [i, turn] of turns.entries())
					messages.push({
						role: turn.role,
						content: turn.content,
						createdAt: turn.createdAt,
						id: `import-${entry.id}-${i}`,
						isImported: true,
						...(i === turns.length - 1 && { forkEntryId: Number(entry.id) }),
						...(turn.attachments ? { attachments: turn.attachments.map((a) => ({ ...a, channelId })) } : {}),
					});
				continue;
			}
			const guest = trySchema(Guest, data.guest).data;
			const attachments = trySchema(Attachments, data.attachments).data;
			const mentions = trySchema(TranscriptMessageSchema.properties.mentions, data.mentions).data;
			const text = typeof data.displayText === "string" ? data.displayText : messageText(entry.model?.[0]);
			messages.push({
				id: `entry-${entry.id}`,
				role: "user",
				content: text,
				forkEntryId: Number(entry.id),
				...(guest ? { guest } : {}),
				...(typeof data.skillSlug === "string" && data.skillSlug
					? {
							skillSlug: data.skillSlug,
							...(typeof data.skillTitle === "string" && { skillTitle: data.skillTitle }),
						}
					: {}),
				...(attachments ? { attachments } : {}),
				...(mentions && { mentions }),
				...(typeof data.templateRevision === "string" && { templateRevision: data.templateRevision }),
				...((data.templateExtras === "include" || data.templateExtras === "omit") && {
					templateExtras: data.templateExtras,
				}),
				...(typeof data.renderedPrompt === "string" && { renderedPrompt: data.renderedPrompt }),
				createdAt,
			});
			continue;
		}

		if (AssistantEntry.is(entry)) {
			const assistantMsg = entry.model?.[0];
			if (assistantMsg?.role !== "assistant") continue;
			const calls: TranscriptToolCall[] = [];

			const errorMessage =
				assistantMsg.errorMessage ||
				(assistantMsg.stopReason === "error"
					? "The model could not finish its answer."
					: assistantMsg.stopReason === "aborted"
						? "The response was canceled."
						: undefined);
			const msg: TranscriptMessage = {
				id: `entry-${entry.id}`,
				role: "assistant",
				content: messageText(assistantMsg),
				forkEntryId: Number(entry.id),
				...(errorMessage && { errorMessage }),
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
				if (block.type === "toolCall") {
					const tc: TranscriptToolCall = {
						id: block.id,
						name: block.name,
						arguments: block.arguments ?? {},
						status: "running",
					};
					calls.push(tc);
					toolCallById.set(tc.id, { tc, message: msg, responseId: entry.id });
				}
			}

			const thinking = visibleThinking(assistantMsg.content);
			if (thinking) msg.thinking = thinking;
			if (calls.length > 0) {
				msg.toolCalls = calls;
				toolMessages.set(entry.id, msg);
			}
			messages.push(msg);
			continue;
		}

		if (ToolResultEntry.is(entry)) {
			const resultMsg = entry.model?.[0];
			if (resultMsg?.role !== "toolResult") continue;
			const binding = toolCallById.get(resultMsg.toolCallId);
			if (binding) {
				const { tc: target, message } = binding;
				const text = extractTextFromToolOutput(resultMsg.content);
				target.result = text;
				target.isError = resultMsg.isError;
				const diagnostics = entry.data?.diagnostics;
				target.status = toolResultStatus(resultMsg.isError, Array.isArray(diagnostics) ? diagnostics : undefined);
				if (!Array.isArray(diagnostics)) {
					// A fork shares the original entries. Older approvals can lack a response ID.
					legacy.push({
						target,
						call: {
							conversationId: entry.conversationId,
							responseId: binding.responseId,
							toolCallId: target.id,
							toolName: target.name,
							startedAt: message.createdAt,
							finishedAt: createdAt,
						},
					});
				}
				if (resultMsg.durationMs !== undefined) target.durationMs = resultMsg.durationMs;
				const details =
					resultMsg.details ?? (isRecord(entry.data) && "details" in entry.data ? entry.data.details : undefined);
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

	// A tool can finish a reply. Match the exact assistant entry, including inherited
	// history in a fork. Providers can reuse call IDs and a result moves forkEntryId.
	if (toolMessages.size && history !== "transfer") {
		// Compare the two JSON numbers directly. The entry column's INTEGER affinity prevents the index lookup.
		const answers = await db.sqlite.all<{ id: number }>(
			`SELECT e.id FROM json_each(?) page JOIN tome_entries e ON e.id = page.value
			WHERE EXISTS (
				SELECT 1 FROM tome_submissions s
				WHERE s.status = 'done' AND s.type = 'input' AND json_valid(s.settlement_json)
					AND json_extract(s.settlement_json, '$.answerEntryId') = page.value
					AND s.conversation_id = e.conversation_id
			)`,
			JSON.stringify([...toolMessages.keys()]),
		);
		for (const { id } of answers) {
			const message = toolMessages.get(id);
			if (message) message.isToolAnswer = true;
		}
	}
	if (legacy.length) {
		const decisions = await db.approvals.legacyRefusals(legacy.map(({ call }) => call));
		for (const { idx, status } of decisions) {
			const target = legacy[idx]?.target;
			if (target && status) target.status = status === "deny" ? "denied" : "cancelled";
		}
	}
	return { messages, ...(earlierThrough !== undefined && { earlierThrough }) };
}
