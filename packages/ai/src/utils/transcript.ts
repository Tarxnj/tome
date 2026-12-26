import type { Context, Message, SystemMessage, Tool, ToolReference, TranscriptContext } from "../types.ts";
import { contentText, getSystemMessageText } from "./text.ts";
export type { TranscriptContext } from "../types.ts";
type SystemRecord = Omit<SystemMessage, "timestamp" | "role"> & { role: string; timestamp?: number };
export type TranscriptMessages = readonly (Message | SystemRecord)[];
function isSystemMessage(message: TranscriptMessages[number]): message is SystemRecord & { role: "system" } {
	return message.role === "system";
}
export function createInitialSystemMessage(
	systemPrompt: string | undefined,
	tools: Tool[] | undefined,
): SystemMessage | undefined {
	if (!systemPrompt?.length && !tools?.length) return undefined;
	return {
		role: "system",
		content: systemPrompt ?? "",
		...(tools?.length ? { toolsAdded: tools } : {}),
		timestamp: 0,
	};
}
function isTranscript(context: Context): context is TranscriptContext {
	return Array.isArray(context.messages) && context.systemPrompt === undefined && context.tools === undefined;
}

function transcript(messages: Message[]): TranscriptContext {
	const context = { messages };
	if (!isTranscript(context)) throw new TypeError("Expected a normalized transcript");
	return context;
}
export function normalizeContext(context: Context): TranscriptContext {
	const head = createInitialSystemMessage(context.systemPrompt, context.tools);
	return transcript(head ? [head, ...context.messages] : context.messages);
}
function isTimedSystemMessage(record: SystemRecord & { role: "system" }): record is SystemMessage {
	return typeof record.timestamp === "number";
}
export function getInitialSystemMessage(messages: TranscriptMessages): SystemMessage | undefined {
	const [first] = messages;
	if (!first || !isSystemMessage(first)) return undefined;
	return isTimedSystemMessage(first) ? first : { ...first, timestamp: 0 };
}
export function withoutInitialSystemMessage(messages: Message[]): Message[] {
	return getInitialSystemMessage(messages) ? messages.slice(1) : messages;
}
function updateTools(tools: Map<string, Tool>, change: SystemRecord, keepRemoved = false) {
	if (!keepRemoved && change.toolsRemoved) for (const { name } of change.toolsRemoved) tools.delete(name);
	if (change.toolsAdded) for (const tool of change.toolsAdded) tools.set(tool.name, tool);
}
function toolsFor(messages: TranscriptMessages, keepRemoved: boolean) {
	const catalog = new Map<string, Tool>();
	for (const entry of messages) if (isSystemMessage(entry)) updateTools(catalog, entry, keepRemoved);
	return Array.from(catalog.values());
}
export function getCurrentTools(messages: TranscriptMessages): Tool[] {
	return toolsFor(messages, false);
}
export function getCurrentSystemMessage(messages: TranscriptMessages): SystemMessage | undefined {
	return mergeSystemMessages(messages, "keyed");
}
function mergeSystemMessages(messages: TranscriptMessages, format: "keyed" | "provider"): SystemMessage | undefined {
	const parts: string[] = [];
	const blocks = new Map<string, string>();
	const active = new Map<string, Tool>();
	let first: number | undefined;
	for (const entry of messages) {
		if (!isSystemMessage(entry)) continue;
		first ??= entry.timestamp;
		updateTools(active, entry);
		const part = contentText(entry.content);
		if (part) parts.push(part);
		if (!entry.sections) continue;
		for (const [key, section] of Object.entries(entry.sections)) {
			if (section === null) blocks.delete(key);
			else blocks.set(key, section);
		}
	}
	if (first === undefined && !active.size) return;
	const result: SystemMessage = { role: "system", timestamp: first ?? 0, content: parts.join("\n\n") };
	if (blocks.size) {
		const sections = Object.fromEntries(blocks);
		// A single object cannot preserve insertion order for integer keys. Keep the provider text in prompt order.
		const keys = blocks.keys();
		if (format === "provider" && Object.keys(sections).some((name) => name !== keys.next().value)) {
			result.content = [...parts, ...blocks.values()].filter(Boolean).join("\n\n");
		} else result.sections = sections;
	}
	if (active.size) result.toolsAdded = Array.from(active.values());
	return result;
}
export function getCurrentSystemPrompt(messages: TranscriptMessages): string {
	const message = mergeSystemMessages(messages, "provider");
	return message ? getSystemMessageText(message) : "";
}
export function collapseSystemMessages(context: TranscriptContext): TranscriptContext {
	const head = mergeSystemMessages(context.messages, "provider");
	const rest = context.messages.filter((message) => message.role !== "system");
	return transcript(head ? [head, ...rest] : rest);
}
export function resolveTranscript(
	context: TranscriptContext,
	supportsMidConvoSystemMessages: boolean | undefined,
): TranscriptContext {
	return supportsMidConvoSystemMessages ? context : collapseSystemMessages(context);
}
export function toToolDeclaration(tool: Tool): Tool {
	return {
		name: tool.name,
		description: tool.description,
		parameters: JSON.parse(JSON.stringify(tool.parameters)),
		...(tool.constrainedSampling === undefined ? {} : { constrainedSampling: tool.constrainedSampling }),
	};
}
export function declarationsEqual(left: Tool, right: Tool): boolean {
	if (left === right) return true;
	if (left.name !== right.name || left.description !== right.description) return false;
	if (left.parameters === right.parameters && left.constrainedSampling === right.constrainedSampling) return true;
	return JSON.stringify(toToolDeclaration(left)) === JSON.stringify(toToolDeclaration(right));
}
export interface ToolStateChanges {
	toolsAdded: Tool[];
	toolsRemoved: ToolReference[];
}
export function getToolStateChanges(previous: readonly Tool[], current: readonly Tool[]): ToolStateChanges {
	const before = new Map(previous.map((tool) => [tool.name, tool]));
	const after = new Map(current.map((tool) => [tool.name, tool]));
	const changed = (tool: Tool, lookup: Map<string, Tool>) => {
		const other = lookup.get(tool.name);
		return !other || !declarationsEqual(tool, other);
	};
	return {
		toolsAdded: current.filter((tool) => changed(tool, before)).map(toToolDeclaration),
		toolsRemoved: previous.filter((tool) => changed(tool, after)).map((tool) => ({ name: tool.name })),
	};
}
export function getDeclaredTools(messages: TranscriptMessages): Tool[] {
	return toolsFor(messages, true);
}
export function hasToolRedefinitions(messages: TranscriptMessages): boolean {
	const declarations = new Map<string, Tool>();
	for (const message of messages) {
		if (!isSystemMessage(message)) continue;
		for (const tool of message.toolsAdded ?? []) {
			const old = declarations.get(tool.name);
			if (old && !declarationsEqual(old, tool)) return true;
			declarations.set(tool.name, tool);
		}
	}
	return false;
}
export function hasNonAdditiveToolChanges(messages: TranscriptMessages): boolean {
	return lastToolReplacement(messages.filter(isSystemMessage)) >= 0;
}
function lastToolReplacement(messages: readonly SystemRecord[]): number {
	const names = new Set<string>();
	let last = -1;
	for (const [index, message] of messages.entries()) {
		if (message.toolsRemoved?.length) last = index;
		for (const tool of message.toolsAdded ?? []) {
			if (names.has(tool.name)) last = index;
			names.add(tool.name);
		}
	}
	return last;
}
export type TranscriptToolSupport = "none" | "additions" | "changes";
export interface TranscriptTools {
	requestTools: Tool[];
	foldedSystemMessages: number;
}
export function resolveTranscriptTools(messages: TranscriptMessages, support: TranscriptToolSupport): TranscriptTools {
	if (support === "changes") return { requestTools: [], foldedSystemMessages: 0 };
	const updates = messages.filter(isSystemMessage);
	const foldedSystemMessages =
		support === "none"
			? updates.length
			: Math.max(getInitialSystemMessage(messages) ? 1 : 0, lastToolReplacement(updates) + 1);
	return {
		requestTools: getCurrentTools(updates.slice(0, foldedSystemMessages)),
		foldedSystemMessages,
	};
}
