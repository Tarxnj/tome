import { contentText, getCurrentSystemPrompt, getCurrentTools, type Message } from "@tome/ai";
import { toToolDeclaration } from "@tome/ai/utils/transcript";
import { estimateTextTokens } from "@tome/ai/utils/token-estimates";
import { utf8ByteLength } from "@tome/kit/output";
import type { ConversationId } from "../conversations/record-ids.ts";
import type { ResolvedAgent } from "../extensions/agent-extension.ts";
import { sectionExtension, toolExtension } from "./resolve-agent.ts";
import { replaySections } from "./prompt-builder.ts";

const sensitive = /(?:api[_-]?key|token|secret|password|passwd|authorization)$/i;
const pair =
	/(\b[\w-]{0,128}(?:api[_-]?key|token|secret|password|passwd|authorization))(["']?\s*[:=]\s*)("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;"'{}[\]]+)/gi;
const hidden = "[redacted]";

/** Mask recognizable credentials in display text. Arbitrary private prose can still be present. */
export function redactPromptSecrets(value: string): string {
	return value
		.replace(
			/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|$)/g,
			"[redacted private key]",
		)
		.replace(
			/\b(?:sk-(?:proj-|ant-)?[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|AKIA[A-Z0-9]{16})\b/g,
			hidden,
		)
		.replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [redacted]")
		.replace(/\bBasic\s+[A-Za-z0-9+/]{12,}=*/gi, "Basic [redacted]")
		.replace(/((?:https?|ssh|postgres(?:ql)?|mysql|redis):\/\/[^\s/@:]+:)[^\s/@]+(@)/gi, "$1[redacted]$2")
		.replace(pair, (_match, key: string, sep: string) => key + sep + hidden);
}

function field(key: string, value: unknown) {
	if (typeof value === "string") return sensitive.test(key) ? hidden : redactPromptSecrets(value);
	if (!sensitive.test(key) || !value || typeof value !== "object" || Array.isArray(value)) return value;
	return Object.fromEntries(
		Object.entries(value).map(([name, item]) => [
			name,
			["const", "default", "example", "examples", "enum"].includes(name) ? hidden : item,
		]),
	);
}

function measure(value: string, safe: string) {
	return { bytes: utf8ByteLength(value), tokens: estimateTextTokens(value), redacted: safe !== value };
}

/** Inspect the effective pre-encoding prompt without retaining user messages or invoking renderers again. */
export function describePrompt(messages: readonly Message[], agent?: ResolvedAgent) {
	const system = messages.filter((message) => message.role === "system");
	const active = replaySections(system);
	function describe(key: string, value: string, extension = "") {
		const text = redactPromptSecrets(value);
		return { key, text, extension, ...measure(value, text) };
	}
	const sections = system.flatMap((message, i) => {
		const text = contentText(message.content);
		let key = `system:${i}`;
		while (active.has(key)) key += "_";
		return text ? [describe(key, text)] : [];
	});
	for (const [key, value] of active) sections.push(describe(key, value, agent && sectionExtension(agent, key)));
	const toolsByName = new Map(agent?.tools.map((tool) => [tool.name, toolExtension(agent, tool.name)]));
	const direct = getCurrentTools(system);
	const visible = new Set(direct.map((tool) => tool.name));
	const nested = agent?.callable.filter((tool) => toolsByName.has(tool.name) && !visible.has(tool.name)) ?? [];
	const tools = [...direct, ...nested].map((tool) => {
		const data = toToolDeclaration(tool);
		const declaration = JSON.stringify(data, field);
		return {
			name: tool.name,
			nested: !visible.has(tool.name),
			declaration,
			extension: toolsByName.get(tool.name) ?? "",
			...measure(JSON.stringify(data), declaration),
		};
	});
	const offered = new Set(tools.map((tool) => tool.name));
	const extensions =
		agent?.extensions.map(({ name, hooks, wraps }) => ({
			name,
			tools: tools.filter((tool) => tool.extension === name).map((tool) => tool.name),
			sections: sections.filter((section) => section.extension === name).map((section) => section.key),
			hooks: Object.keys(hooks ?? {}),
			wraps: (wraps ?? []).flatMap((wrap) => {
				const target = wrap.kind === "tool" ? wrap.tool : wrap.section;
				return (wrap.kind === "tool" ? offered.has(target) : active.has(target))
					? [{ kind: wrap.kind, target }]
					: [];
			}),
		})) ?? [];
	const value = getCurrentSystemPrompt(system);
	const prompt = redactPromptSecrets(value);
	return { prompt, ...measure(value, prompt), sections, tools, extensions };
}

export type PromptComposition = ReturnType<typeof describePrompt>;

/** A private, opt-in observation after request hooks and before provider-specific encoding. */
export interface PromptObservation {
	readonly conversationId: ConversationId;
	readonly runId: string;
	readonly stepKey: string;
	readonly provider: string;
	readonly modelId: string;
	readonly thinkingLevel: string;
	readonly attempt: number;
	readonly at: number;
	readonly composition: PromptComposition;
}
