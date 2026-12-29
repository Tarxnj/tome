import { expectPresent } from "../../../../../test/expect-present.ts";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@tome/ai";
import { configureAgent, conversationId, type CompactionSettings } from "@tome/agent";
import { readSchema, UsageReportSchema } from "@tome/shared";
import { useChatHost } from "../../../test/support/chat-host.js";
import { startServer, waitFor } from "../../../test/host/fixtures/test-server.js";

it("reports current context separately from spend without returning prompt text or counting a fork twice", async () => {
	const { server, api, faux } = await startServer();
	const agent = expectPresent(await server.db.getAgent("agent-tome"));
	await writeFile(join(agent.workspaceDir, "AGENTS.md"), "Use private project marker office-address.");
	await writeFile(join(agent.workspaceDir, "test.txt"), "Private report account-balance");
	await server.db.skills.upsert({
		slug: "short",
		title: "Short",
		instructions: "Always use short replies.",
		agentIds: [agent.id],
		summary: "Brief",
	});
	const chat = await server.runtime.createChannel({ agentId: agent.id });
	const child = await server.runtime.createChannel({
		agentId: agent.id,
		startedBy: "subagent",
		parentChannelId: chat.id,
	});
	const get = () => api<import("@tome/shared").UsageReport>(`/api/channels/${chat.id}/usage`);
	expect((await api("/api/channels/missing/usage")).status).toBe(404);
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("read", { path: "test.txt" }, { id: "read" })], { stopReason: "toolUse" }),
		fauxAssistantMessage("Ready"),
		fauxAssistantMessage("Child ready"),
	]);
	for (const target of [chat, child]) {
		await server.runtime.sendMessage(target.id, { content: "Check @test.txt", skillSlug: "short" });
		await waitFor(async () => ((await server.runtime.isChannelRunning(target.id)) ? undefined : true));
	}
	const { status, data } = await get();
	expect(status).toBe(200);
	expect(data.context.used).toBeGreaterThan(0);
	expect(data.context.parts.reduce((n, part) => n + part.tokens, 0)).toBe(data.context.used);
	expect(data.context.window).toBeGreaterThan(expectPresent(data.context.blocking));
	expect(data.context.blocking).toBeGreaterThan(expectPresent(data.context.background));
	for (const label of [
		"AGENTS.md",
		"System instructions",
		"Skill · short",
		"Tool definitions",
		"Tool results",
		"Selected files",
	]) {
		expect(data.context.parts.find((row) => row.label === label)?.tokens, label).toBeGreaterThan(0);
	}
	expect(data.workspace.reduce((n, row) => n + row.replies, 0)).toBe(3);
	expect(data.workspace.filter((row) => row.scope === "helper").reduce((n, row) => n + row.replies, 0)).toBe(1);
	expect(JSON.stringify(data)).not.toMatch(/office-address|account-balance|Always use short replies|Check @/);
	await server.runtime.forkChannel(chat.id);
	expect((await get()).data.workspace.reduce((n, row) => n + row.replies, 0)).toBe(3);
});

describe("conversation compaction thresholds", () => {
	const { start } = useChatHost();
	it.each<{ compaction: CompactionSettings | null; blocking: number | null; background: number | null }>([
		{ compaction: { enabled: false }, blocking: null, background: null },
		{ compaction: { reserveTokens: 8_000, backgroundTokens: 12_000 }, blocking: 120_000, background: 108_000 },
		{ compaction: { reserveTokens: 8_000, backgroundTokens: 0 }, blocking: 120_000, background: null },
		{
			compaction: {
				enabled: false,
				modelOverrides: { "chat-fixture/studio": { enabled: true, reserveTokens: 7_000, backgroundTokens: 6_000 } },
			},
			blocking: 121_000,
			background: 115_000,
		},
		{
			compaction: { modelOverrides: { "chat-fixture/studio": { enabled: false } } },
			blocking: null,
			background: null,
		},
		{ compaction: { reserveTokens: 200_000, backgroundTokens: 10_000 }, blocking: 0, background: 0 },
		{ compaction: null, blocking: 111_616, background: 78_848 },
	])("reports the saved policy $compaction", async ({ compaction, blocking, background }) => {
		const { live, call } = await start();
		const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
		await configureAgent(live.runtime.store, conversationId(chat.runtimeConversationId), { compaction });
		const response = await call(`/api/channels/${chat.id}/usage`);
		expect(response.status).toBe(200);
		const report = readSchema(UsageReportSchema, await response.json());
		expect(report.context).toMatchObject({ window: 128_000, blocking, background });
		expect(await live.runtime.isChannelRunning(chat.id)).toBe(false);
	});

	it("displays the same automatic thresholds for a small custom model as the runtime", async () => {
		const { live, call } = await start();
		const local = fauxProvider({
			provider: "local-small",
			models: [{ id: "tiny", contextWindow: 8192, maxTokens: 1024 }],
		});
		live.auth.models.setProvider(local.provider);
		const chat = await live.runtime.createChannel({
			agentId: "agent-tome",
			provider: "local-small",
			modelId: "tiny",
		});
		const usage = await call(`/api/channels/${chat.id}/usage`);
		expect(readSchema(UsageReportSchema, await usage.json()).context).toMatchObject({
			window: 8192,
			blocking: 7144,
			background: 5047,
		});
	});

	it("uses the selected model's override after a change and keeps each helper's policy separate", async () => {
		const { live, call } = await start();
		const models = fauxProvider({ provider: "usage-models", models: [{ id: "other", contextWindow: 160_000 }] });
		live.auth.models.setProvider(models.provider);
		const parent = await live.runtime.createChannel({ agentId: "agent-tome" });
		const child = await live.runtime.createChannel({
			agentId: "agent-tome",
			startedBy: "subagent",
			parentChannelId: parent.id,
		});
		await configureAgent(live.runtime.store, conversationId(parent.runtimeConversationId), {
			compaction: { enabled: false },
		});
		const id = conversationId(child.runtimeConversationId);
		await configureAgent(live.runtime.store, id, {
			compaction: {
				reserveTokens: 2_000,
				backgroundTokens: 3_000,
				modelOverrides: {
					"chat-fixture/studio": { reserveTokens: 8_000, backgroundTokens: 12_000 },
					"usage-models/other": { reserveTokens: 6_000, backgroundTokens: 11_000 },
				},
			},
		});
		const usage = async (channel: string) => {
			const response = await call(`/api/channels/${channel}/usage`);
			expect(response.status).toBe(200);
			return readSchema(UsageReportSchema, await response.json()).context;
		};
		expect(await usage(parent.id)).toMatchObject({ blocking: null, background: null });
		expect(await usage(child.id)).toMatchObject({ blocking: 120_000, background: 108_000 });
		const changed = await call(`/api/channels/${child.id}`, {
			method: "PATCH",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ modelProvider: "usage-models", modelId: "other" }),
		});
		expect(changed.status).toBe(200);
		expect(await usage(child.id)).toMatchObject({ window: 160_000, blocking: 154_000, background: 143_000 });
		await configureAgent(live.runtime.store, id, {
			compaction: { reserveTokens: 5_000, backgroundTokens: 0 },
		});
		expect(await usage(child.id)).toMatchObject({ blocking: 155_000, background: null });
		expect(await usage(parent.id)).toMatchObject({ blocking: null, background: null });
		live.auth.models.deleteProvider("usage-models");
		expect(await usage(child.id)).toMatchObject({ window: null, blocking: null, background: null });
	});
});

describe("conversation instructions", () => {
	const { start, currentCapabilities } = useChatHost();
	it("shows recorded instructions and active tool names only on a separate authenticated read", async () => {
		const host = await start();
		const { db, runtime } = host.live;
		const agentId = "agent-tome";
		await db.updateAgent(agentId, { enabledTools: ["read"], instructions: "Read the first chapter." });
		const chat = await runtime.createChannel({ agentId });
		const url = `/api/channels/${chat.id}/instructions`;
		expect((await host.call("/api/channels/missing/instructions")).status).toBe(404);
		expect((await fetch(host.live.url + url)).ok).toBe(false);
		expect(await (await host.call(url)).json()).toEqual({
			prompt: "",
			bytes: 0,
			tokens: 0,
			redacted: false,
			toolMenu: "",
			sections: [],
			tools: [],
			extensions: [],
			request: null,
			requests: [],
			next: null,
		});
		const first = await currentCapabilities(host, chat.id);
		expect(first.prompt).toContain("Read the first chapter.");
		expect(first.tools).toEqual(["read"]);
		await db.updateAgent(agentId, { enabledTools: [], instructions: "Review the conclusion." });
		const saved = await host.call(url);
		expect(saved.headers.get("cache-control")).toContain("no-store");
		const firstPage = await saved.json();
		expect(firstPage).toMatchObject({
			prompt: first.prompt,
			toolMenu: "Available tools: read.",
			tools: [{ name: "read", nested: false }],
			request: { modelId: "studio" },
		});
		expect(firstPage.requests).toHaveLength(1);
		const second = await currentCapabilities(host, chat.id);
		expect(second.prompt).toContain("Review the conclusion.");
		expect(second.prompt).not.toContain("Read the first chapter.");
		expect(second.tools).toEqual([]);
		const latest = await (await host.call(url)).json();
		expect(latest.requests).toHaveLength(2);
		expect(latest).toMatchObject({
			prompt: second.prompt,
			tools: [],
			toolMenu: "This chat has no action tools enabled.",
		});
		expect(await (await host.call(`${url}?request=${firstPage.request.id}`)).json()).toMatchObject({
			prompt: first.prompt,
			request: firstPage.request,
		});
	});
});
