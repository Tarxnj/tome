import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { it, expect, vi, afterEach } from "vitest";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { startServer } from "../../../test/host/fixtures/test-server.js";
import * as access from "../../../src/security.js";

afterEach(() => {
	vi.restoreAllMocks();
});

it("reports an incomplete search if a file or subfolder becomes inaccessible during traversal", async () => {
	const {
		server: { db, runtime },
		faux,
	} = await startServer();
	const agent = await db.createProject({ name: "Find", projectMachine: "", enabledTools: ["grep", "find"] });
	const chat = await runtime.createChannel({ agentId: agent.id, approvalMode: "auto_approve" });
	const dir = join(agent.workspaceDir, "private");
	const protectedFile = join(agent.workspaceDir, "protected.txt");
	mkdirSync(dir);
	writeFileSync(protectedFile, "private");
	writeFileSync(join(dir, "report.txt"), "private");
	writeFileSync(join(agent.workspaceDir, "public.txt"), "match");
	const guard = access.assertWithinWorkspace;
	const visited = new Set<string>();
	vi.spyOn(access, "assertWithinWorkspace").mockImplementation((...args) => {
		const path = guard(...args);
		if (path === protectedFile || (path === dir && visited.has(path))) throw Error("Unavailable");
		if (path === dir) visited.add(path);
		return path;
	});
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("find", { query: "*.txt" }, { id: "path" })], { stopReason: "toolUse" }),
		fauxAssistantMessage([fauxToolCall("grep", { pattern: "match" }, { id: "text" })], { stopReason: "toolUse" }),
		fauxAssistantMessage("Finished"),
	]);
	await runtime.sendMessage(chat.id, { content: "Locate files." });
	await expect.poll(() => runtime.isChannelRunning(chat.id)).toBe(false);
	const calls = expectPresent(await runtime.getChannelDetail(chat.id)).messages.flatMap((m) => m.toolCalls ?? []);
	for (const id of ["text", "path"]) {
		const text = calls.find((c) => c.id === id)?.result;
		expect(text).toContain("public.txt");
		expect(text).not.toContain("private");
		expect(text).toContain("Search incomplete");
	}
});

it("reports that a result limit stopped a local text or filename search", async () => {
	const {
		server: { db, runtime },
		faux,
	} = await startServer();
	const agent = await db.createProject({ name: "Reports", enabledTools: ["grep", "find"] });
	const chat = await runtime.createChannel({ agentId: agent.id, approvalMode: "auto_approve" });
	for (const name of ["north.txt", "south.txt"]) writeFileSync(join(agent.workspaceDir, name), "match");
	faux.setResponses([
		fauxAssistantMessage(
			[
				fauxToolCall("find", { query: "*.txt", maxResults: 1 }, { id: "path" }),
				fauxToolCall("grep", { pattern: "match", maxResults: 1 }, { id: "text" }),
				fauxToolCall("find", { query: "*.txt" }, { id: "all" }),
			],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage("Done"),
	]);
	await runtime.sendMessage(chat.id, { content: "Locate reports." });
	await expect.poll(() => runtime.isChannelRunning(chat.id)).toBe(false);
	const calls = expectPresent(await runtime.getChannelDetail(chat.id)).messages.flatMap((m) => m.toolCalls ?? []);
	for (const id of ["text", "path"]) {
		const result = calls.find((c) => c.id === id)?.result;
		expect(result?.match(/\.txt/g)).toHaveLength(1);
		expect(result).toContain("Search incomplete");
	}
	const all = calls.find((c) => c.id === "all")?.result;
	expect(all?.match(/\.txt/g)).toHaveLength(2);
	expect(all).not.toContain("Search incomplete");
});
