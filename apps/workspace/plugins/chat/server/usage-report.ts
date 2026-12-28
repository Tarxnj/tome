import { recordedCalls, usageKinds, usageTotals } from "./recorded-usage.js";
import {
	compactionPolicy,
	conversationId,
	AGENT_STATE_NS,
	type AgentState,
	resolveSettings,
	estimateContext,
	readContext,
	replaySections,
} from "@tome/agent";
import { getCurrentSystemPrompt, getSystemMessageText, type Message } from "@tome/ai";
import { estimateMessageTokens, estimateTextTokens } from "@tome/ai/utils/token-estimates";
import type { RecordedInstructions, UsageReport } from "@tome/shared";
import type { AppContext } from "../../../src/extensions/app-registry.js";
import { HttpError } from "@tome/spine/http";

function contextParts(messages: readonly Message[], used: number) {
	const counts = new Map<string, number>();
	function add(label: string, tokens: number) {
		if (tokens > 0) counts.set(label, (counts.get(label) ?? 0) + tokens);
	}
	for (const message of messages) {
		const total = estimateMessageTokens(message);
		if (message.role === "assistant" || message.role === "toolResult") {
			add(message.role === "assistant" ? "Replies and tool calls" : "Tool results", total);
			continue;
		}
		const system = message.role === "system";
		const text = system
			? getSystemMessageText(message)
			: typeof message.content === "string"
				? message.content
				: message.content
						.filter((part) => part.type === "text")
						.map((part) => part.text)
						.join("");
		let remaining = total;
		function take(label: string, value: number) {
			const tokens = Math.min(remaining, value);
			add(label, tokens);
			remaining -= tokens;
		}
		if (system) take("Tool definitions", total - estimateTextTokens(text));
		const skill = !system && text.match(/^<skill name="([a-z0-9-]{2,40})"[^>]*>[\s\S]*?<\/skill>\s*/i);
		if (skill) take(`Skill · ${skill[1]}`, estimateTextTokens(skill[0]));
		for (const guidance of text.matchAll(
			/Workspace guidance from [^\n]*AGENTS(?:\.override)?\.md applies only to project tasks[^\n]*\n[^\n]*/g,
		)) {
			take("AGENTS.md", estimateTextTokens(guidance[0]));
		}
		if (!system && text.includes("Selected workspace files and project guidance")) {
			for (const file of text.matchAll(/^\{"file":.*"firstLine":\d+,"text":.*$/gm))
				take("Selected files", estimateTextTokens(file[0]));
		}
		add(system ? "System instructions" : "User messages and attachments", remaining);
	}
	// Only the total comes from the runtime. Apportion it by estimated size, rounding at each boundary.
	let weight = [...counts.values()].reduce((sum, n) => sum + n, 0);
	let left = used;
	return [...counts]
		.sort((a, b) => b[1] - a[1])
		.map(([label, size]) => {
			const tokens = Math.round((left * size) / weight);
			weight -= size;
			left -= tokens;
			return { label, tokens };
		});
}

async function savedContext({ db, runtime }: Pick<AppContext, "db" | "runtime">, id: string) {
	const chat = await db.getChannel(id);
	if (!chat) throw new HttpError(404, "Conversation not found.");
	const view = await readContext(runtime.store, conversationId(chat.runtimeConversationId));
	return { chat, view };
}

// Read the saved system entries. Rendering again would show later changes to files and settings.
export async function recordedInstructions(
	host: Pick<AppContext, "db" | "runtime">,
	id: string,
): Promise<RecordedInstructions> {
	const { view } = await savedContext(host, id);
	return {
		prompt: getCurrentSystemPrompt(view.messages),
		toolMenu: replaySections(view.messages).get("tome-tools") ?? "",
	};
}

export async function usageReport(
	{ db, runtime, auth }: Pick<AppContext, "db" | "runtime" | "auth">,
	id: string,
): Promise<UsageReport> {
	const { chat, view } = await savedContext({ db, runtime }, id);
	const provider = chat.modelProvider;
	const modelId = chat.modelId;
	const model = provider && modelId ? auth.models.getModels(provider).find((m) => m.id === modelId) : undefined;
	const window = model?.contextWindow || null;
	const agent = await runtime.store.getState<AgentState>(conversationId(chat.runtimeConversationId), AGENT_STATE_NS);
	const policy = compactionPolicy(
		resolveSettings(undefined, window ?? 0),
		{ provider: provider ?? "", modelId: modelId ?? "" },
		agent?.compaction,
	);
	const blocking = window && policy.enabled ? Math.max(0, window - policy.reserveTokens) : null;
	// Group original replies and specialist calls once, even when forks share their history.
	const workspace = await db.sqlite.all<UsageReport["workspace"][number]>(
		`
		WITH RECURSIVE family(id) AS (
			SELECT ? UNION SELECT c.id FROM tome_app_channels c JOIN family f ON c.parent_channel_id=f.id
			WHERE c.started_by='subagent'
		), ${recordedCalls}, replies AS (
			SELECT date(e.timestamp/1000,'unixepoch') AS day,
				COALESCE(json_extract(e.data,'$.provider') || '/' || json_extract(e.data,'$.model'),'Unknown') AS model,
				a.name AS project,
				COALESCE((SELECT json_extract(value_json,'$.machine') FROM tome_state s
					WHERE s.conversation_id=e.conversation_id AND s.namespace='workspace.context' AND s.seq<=e.seq
					ORDER BY s.seq DESC LIMIT 1),NULLIF(a.project_machine,''),'This host') AS machine,
				CASE WHEN c.id=? THEN 'chat' WHEN c.id IN family THEN 'helper' ELSE 'other' END AS scope,
				json_extract(e.data,'$.usage') AS usage
			FROM calls e JOIN tome_app_channels c ON c.runtime_conversation_id=e.conversation_id
			JOIN tome_app_agents a ON a.id=c.agent_id
		)
		SELECT day,model,project,machine,scope,${usageTotals}
		FROM replies WHERE usage IS NOT NULL GROUP BY day,model,project,machine,scope ORDER BY day DESC
	`,
		id,
		...usageKinds,
		id,
	);
	const used = estimateContext(view, []);
	return {
		context: {
			used,
			window,
			blocking,
			background:
				blocking !== null && policy.backgroundTokens > 0 ? Math.max(0, blocking - policy.backgroundTokens) : null,
			parts: contextParts(view.messages, used),
		},
		workspace,
	};
}
