import {
	AssistantEntry,
	compactionPolicy,
	conversationId,
	DEFAULT_SETTINGS,
	estimateContext,
	readContext,
} from "@tome/agent";
import { getSystemMessageText, type Message } from "@tome/ai";
import { estimateMessageTokens, estimateTextTokens } from "@tome/ai/utils/token-estimates";
import type { UsageReport } from "@tome/shared";
import type { AppContext } from "../../../src/extensions/app-registry.js";
import { HttpError } from "../../../src/http/http-body.js";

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

export async function usageReport(
	{ db, runtime, auth }: Pick<AppContext, "db" | "runtime" | "auth">,
	id: string,
): Promise<UsageReport> {
	const chat = await db.getChannel(id);
	if (!chat) throw new HttpError(404, "Conversation not found.");
	const view = await readContext(runtime.store, conversationId(chat.runtimeConversationId));
	const provider = chat.modelProvider;
	const modelId = chat.modelId;
	const model = provider && modelId ? auth.models.getModels(provider).find((m) => m.id === modelId) : undefined;
	const window = model?.contextWindow || null;
	const policy = compactionPolicy(DEFAULT_SETTINGS, { provider: provider ?? "", modelId: modelId ?? "" });
	const blocking = window && policy.enabled ? Math.max(0, window - policy.reserveTokens) : null;
	// Count each stored assistant entry once, even when several forks share its history.
	const workspace = await db.sqlite.all<UsageReport["workspace"][number]>(
		`
		WITH RECURSIVE family(id) AS (
			SELECT ? UNION SELECT c.id FROM tome_app_channels c JOIN family f ON c.parent_channel_id=f.id
			WHERE c.started_by='subagent'
		), replies AS (
			SELECT date(e.timestamp/1000,'unixepoch') AS day,
				COALESCE(json_extract(e.model_json,'$[0].provider') || '/' || json_extract(e.model_json,'$[0].model'),'Unknown') AS model,
				a.name AS project,
				COALESCE((SELECT json_extract(value_json,'$.machine') FROM tome_state s
					WHERE s.conversation_id=e.conversation_id AND s.namespace='workspace.context' AND s.seq<=e.seq
					ORDER BY s.seq DESC LIMIT 1),NULLIF(a.project_machine,''),'This host') AS machine,
				CASE WHEN c.id=? THEN 'chat' WHEN c.id IN family THEN 'helper' ELSE 'other' END AS scope,
				json_extract(e.model_json,'$[0].usage') AS usage
			FROM tome_entries e JOIN tome_app_channels c ON c.runtime_conversation_id=e.conversation_id
			JOIN tome_app_agents a ON a.id=c.agent_id WHERE e.kind=? AND json_valid(e.model_json)
		)
		SELECT day,model,project,machine,scope,count(*) AS replies,
			total(json_extract(usage,'$.totalTokens')) AS tokens,
			total(json_extract(usage,'$.cost.total')) AS cost,
			sum(CASE WHEN coalesce(json_extract(usage,'$.cost.total'),0)=0 AND json_extract(usage,'$.totalTokens')>0
				AND NOT coalesce(json_extract(usage,'$.cost.totalFromProvider'),0) THEN 1 ELSE 0 END) AS unpriced
		FROM replies WHERE usage IS NOT NULL GROUP BY day,model,project,machine,scope ORDER BY day DESC
	`,
		id,
		id,
		AssistantEntry.kind,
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
