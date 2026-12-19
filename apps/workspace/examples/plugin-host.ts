import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { defineTool } from "@tome/agent";
import { fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { definePlugin, sendJson } from "@tome/server/v1";
import { createTestHost } from "@tome/server/v1/testing";

const tickets = new Map([["42", "shipped"]]);
const lookup = defineTool({
	name: "lookup_ticket",
	description: "Read a ticket status.",
	parameters: Type.Object({ id: Type.String() }),
	replay: "safe",
	async execute({ id }) {
		return { output: [{ type: "text", text: tickets.get(id) ?? "unknown" }] };
	},
});

const support = definePlugin({
	name: "support",
	version: "1",
	agent: { tools: [lookup] },
	start: () => ({
		handle({ req, url, res }) {
			if (req.method !== "GET" || url.pathname !== "/api/ticket") return false;
			const status = tickets.get(url.searchParams.get("id") ?? "");
			sendJson(res, status ? 200 : 404, { status: status ?? "unknown" });
			return true;
		},
	}),
});

const { host, request, dispose } = await createTestHost({ appExtensions: [support] });
try {
	const response = await request("/api/ticket?id=42");
	assert.equal(response.status, 200);
	assert.deepEqual(await response.json(), { status: "shipped" });

	const script = fauxProvider({ provider: "demo", models: [{ id: "support", name: "Support" }] });
	host.auth.models.setProvider(script.provider);
	await host.db.updateSettings({ defaultProvider: "demo", defaultModel: "support", onboardingCompleted: true });
	await host.db.changeTools("agent-tome", { [lookup.name]: true });
	const project = await host.db.createProject({ name: "Support", enabledTools: [lookup.name] });
	let status: string | undefined;
	script.setResponses([
		fauxAssistantMessage([fauxToolCall("lookup_ticket", { id: "42" })], { stopReason: "toolUse" }),
		({ messages }) => {
			const result = messages.find((m) => m.role === "toolResult" && m.toolName === "lookup_ticket");
			if (result?.role === "toolResult" && !result.isError)
				status = result.content.find((part) => part.type === "text")?.text;
			return fauxAssistantMessage("Ticket 42 shipped.");
		},
	]);
	const chat = await host.runtime.createChannel({ agentId: project.id, approvalMode: "auto_approve" });
	await host.runtime.sendMessage(chat.id, { content: "Where is ticket 42?" });
	const deadline = AbortSignal.timeout(10_000);
	while (await host.runtime.isChannelRunning(chat.id)) await delay(20, undefined, { signal: deadline });
	assert.equal(status, "shipped");
	console.log("The workspace route and agent tool both returned", status);
} finally {
	await dispose();
}
