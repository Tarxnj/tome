import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	conversationId,
	createRuntime,
	defineAgent,
	defineTool,
	SqliteConversationStore,
	ToolResultEntry,
} from "@tome/agent";
import { createModels, fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall, Type } from "@tome/ai";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { SqliteDurableEngine } from "@tome/engine-sqlite";

type ChildCheckpoint = {
	readonly children: readonly { readonly topic: string; readonly runId: string; readonly conversationId: number }[];
};

const delegateParams = Type.Object({ topics: Type.Array(Type.String()) });

const dir = await mkdtemp(join(tmpdir(), "tome-subagents-"));
const dbPath = join(dir, "subagents.sqlite");

const scripted = fauxProvider();
const respond: Parameters<typeof scripted.setResponses>[0][number] = (ctx) => {
	const lastUser = [...ctx.messages].reverse().find((m) => m.role === "user");
	const prompt = typeof lastUser?.content === "string" ? lastUser.content : "";
	if (prompt === "Research billing") {
		return fauxAssistantMessage([fauxText("Billing uses idempotent webhooks.")]);
	}
	if (prompt === "Research auth") {
		return fauxAssistantMessage([fauxText("Auth uses short-lived OAuth tokens.")]);
	}
	if (ctx.messages.some((m) => m.role === "toolResult")) {
		return fauxAssistantMessage([fauxText("Combined findings from both subagents.")]);
	}
	return fauxAssistantMessage([fauxToolCall("delegate_research", { topics: ["billing", "auth"] }, { id: "fan-1" })], {
		stopReason: "toolUse",
	});
};
scripted.setResponses([respond, respond, respond, respond]);

const models = createModels();
models.setProvider(scripted.provider);
const model = scripted.getModel();

const researcher = defineAgent({
	name: "research-subagent",
	model: { provider: model.provider, modelId: model.id },
	instructions: "Summarize the assigned topic in one sentence.",
});

try {
	const db = await openNodeSqliteDatabase(dbPath);
	try {
		const store = await SqliteConversationStore.open(db);
		try {
			const engine = await SqliteDurableEngine.open(db, { pollIntervalMs: 15, ownsDb: false });
			const runtime = createRuntime({
				models,
				agents: [researcher],
				store,
				engine,
				ownsStore: false,
				ownsEngine: true,
			});
			try {
				const delegateResearch = defineTool<typeof delegateParams, never, ChildCheckpoint>({
					name: "delegate_research",
					description: "Spawn parallel subagent conversations and wait for all of them to settle.",
					parameters: delegateParams,
					replay: "unsafe",
					async execute({ topics }, api) {
						if (api.wake?.kind === "children") {
							const byRunId = new Map((api.checkpoint?.children ?? []).map((child) => [child.runId, child]));
							const reports: string[] = [];
							for (const outcome of api.wake.outcomes) {
								if (outcome.status !== "completed") {
									throw new Error(`Child run ${outcome.runId} did not complete: ${outcome.status}`);
								}
								const meta = byRunId.get(outcome.runId);
								const child = meta
									? await runtime.openConversation(conversationId(meta.conversationId))
									: undefined;
								const view = child ? await child.context() : undefined;
								const last = view?.messages.at(-1);
								const summary =
									last?.role === "assistant"
										? last.content.map((part) => (part.type === "text" ? part.text : "")).join("")
										: outcome.status;
								reports.push(`${meta?.topic ?? outcome.runId}: ${summary}`);
							}
							return { output: [{ type: "text", text: reports.join("\n") }] };
						}

						const children: {
							readonly topic: string;
							readonly runId: string;
							readonly conversationId: number;
						}[] = [];
						for (const topic of topics) {
							const child = await runtime.fromAgent(researcher, { metadata: { topic } });
							const handle = await child.submit({ type: "input", content: `Research ${topic}` });
							if (!handle.runId) throw new Error(`Expected active runId for topic ${topic}`);
							children.push({ topic, runId: handle.runId, conversationId: child.id });
						}
						return {
							kind: "wait",
							runIds: children.map((c) => c.runId),
							policy: "allSettled",
							checkpoint: { children },
						};
					},
				});

				const coordinator = defineAgent({
					name: "coordinator",
					model: { provider: model.provider, modelId: model.id },
					tools: [delegateResearch],
				});

				const res = await runtime.run(coordinator, "Research billing and auth in parallel.");
				assert.equal(res.submission.status, "done");
				assert.deepEqual(res.answer?.content, [{ type: "text", text: "Combined findings from both subagents." }]);

				const toolEntries = (await res.conversation.entries({}, 50)).items.filter(ToolResultEntry.is);
				const msg = toolEntries[0]?.model?.[0];
				const text =
					msg?.role === "toolResult"
						? msg.content.map((part) => (part.type === "text" ? part.text : "")).join("\n")
						: "";
				assert.ok(text.includes("billing: Billing uses idempotent webhooks."));
				assert.ok(text.includes("auth: Auth uses short-lived OAuth tokens."));

				console.log("Parent status:", res.submission.status);
				console.log(`Combined tool report:\n${text}`);
			} finally {
				await runtime.close();
			}
		} finally {
			await store.close();
		}
	} finally {
		await db.close();
	}
} finally {
	await rm(dir, { recursive: true, force: true });
}
