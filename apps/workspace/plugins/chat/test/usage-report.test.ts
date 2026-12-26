import { expectPresent } from "../../../../../test/expect-present.ts";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { useChatHost } from "../../../test/support/chat-host.js";
import { startServer, waitFor } from "../../../test/host/fixtures/test-server.js";

it("reports current context separately from spend without returning prompt text or counting a fork twice", async () => {
	const { server, api, faux } = await startServer();
	const agent = expectPresent(await server.db.getAgent("agent-tome"));
	await writeFile(join(agent.workspaceDir, "AGENTS.md"), "Use private project marker 67402.");
	await writeFile(join(agent.workspaceDir, "test.txt"), "Private report 9281");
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
	expect(JSON.stringify(data)).not.toMatch(/67402|9281|Always use short replies|Check @/);
	await server.runtime.forkChannel(chat.id);
	expect((await get()).data.workspace.reduce((n, row) => n + row.replies, 0)).toBe(3);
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
		expect(await (await host.call(url)).json()).toEqual({ prompt: "", toolMenu: "" });
		const first = await currentCapabilities(host, chat.id);
		expect(first.prompt).toContain("Read the first chapter.");
		expect(first.tools).toEqual(["read"]);
		await db.updateAgent(agentId, { enabledTools: [], instructions: "Review the conclusion." });
		const saved = await host.call(url);
		expect(saved.headers.get("cache-control")).toContain("no-store");
		expect(await saved.json()).toEqual({ prompt: first.prompt, toolMenu: "Available tools: read." });
		const second = await currentCapabilities(host, chat.id);
		expect(second.prompt).toContain("Review the conclusion.");
		expect(second.prompt).not.toContain("Read the first chapter.");
		expect(second.tools).toEqual([]);
		expect(await (await host.call(url)).json()).toEqual({
			prompt: second.prompt,
			toolMenu: "This chat has no action tools enabled.",
		});
	});
});
