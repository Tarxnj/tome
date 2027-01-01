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

it("omits ignored output from the agent's path and text searches while allowing a requested file", async () => {
	const {
		server: { db, runtime },
		faux,
	} = await startServer();
	const project = await db.createProject({ name: "Index", enabledTools: ["grep", "find"] });
	const chat = await runtime.createChannel({ agentId: project.id, approvalMode: "auto_approve" });
	writeFileSync(join(project.workspaceDir, ".gitignore"), "*.log\n");
	for (const path of ["current.txt", "old.log"]) writeFileSync(join(project.workspaceDir, path), "review");
	faux.setResponses([
		fauxAssistantMessage(
			[
				fauxToolCall("find", { query: "*.log" }, { id: "file" }),
				fauxToolCall("grep", { pattern: "review" }, { id: "text" }),
				fauxToolCall("grep", { pattern: "review", path: "old.log" }, { id: "direct" }),
			],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage("Done"),
	]);
	await runtime.sendMessage(chat.id, { content: "Review the notes." });
	await expect.poll(() => runtime.isChannelRunning(chat.id)).toBe(false);
	const calls = expectPresent(await runtime.getChannelDetail(chat.id)).messages.flatMap((m) => m.toolCalls ?? []);
	const output = (id: string) => calls.find((call) => call.id === id)?.result;
	expect(output("file")).toContain("No files matched.");
	expect(output("text")).toContain("current.txt");
	expect(output("text")).not.toContain("old.log");
	expect(output("direct")).toContain("old.log");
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

it("distinguishes a clipped file from a complete file at the exact line limit", async () => {
	const {
		server: { db, runtime },
		faux,
	} = await startServer();
	const agent = await db.createProject({ name: "Lines", enabledTools: ["grep"] });
	const chat = await runtime.createChannel({ agentId: agent.id, approvalMode: "auto_approve" });
	writeFileSync(join(agent.workspaceDir, "report.txt"), "marker one\nmarker two");
	faux.setResponses([
		fauxAssistantMessage(
			[
				fauxToolCall("grep", { path: "report.txt", pattern: "marker", maxResults: 1 }, { id: "clipped" }),
				fauxToolCall("grep", { path: "report.txt", pattern: "marker", maxResults: 2 }, { id: "complete" }),
			],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage("Done"),
	]);
	await runtime.sendMessage(chat.id, { content: "Search the report." });
	await expect.poll(() => runtime.isChannelRunning(chat.id)).toBe(false);
	const calls = expectPresent(await runtime.getChannelDetail(chat.id)).messages.flatMap((m) => m.toolCalls ?? []);
	const clipped = calls.find(({ id }) => id === "clipped")?.result;
	expect(clipped).toContain("report.txt:1: marker one");
	expect(clipped).not.toContain("marker two");
	expect(clipped).toContain("Search incomplete");
	const complete = calls.find(({ id }) => id === "complete")?.result;
	expect(complete).toContain("report.txt:2: marker two");
	expect(complete).not.toContain("Search incomplete");
});

it("finishes the turn after a grep pattern exceeds its matching deadline", async () => {
	const {
		server: { db, runtime },
		faux,
	} = await startServer();
	const agent = await db.createProject({ name: "Search", enabledTools: ["grep"] });
	const chat = await runtime.createChannel({ agentId: agent.id, approvalMode: "auto_approve" });
	writeFileSync(join(agent.workspaceDir, "report.txt"), `${"a".repeat(100_000)}X`);
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("grep", { path: "report.txt", pattern: "(a|aa)+$" }, { id: "search" })]),
		fauxAssistantMessage("Search finished"),
	]);
	await runtime.sendMessage(chat.id, { content: "Search the report." });
	await expect.poll(() => runtime.isChannelRunning(chat.id)).toBe(false);
	const detail = expectPresent(await runtime.getChannelDetail(chat.id));
	const result = detail.messages.flatMap((m) => m.toolCalls ?? []).find(({ id }) => id === "search")?.result;
	expect(result).toContain("Search incomplete");
	expect(result).toContain("pattern exceeded the one second matching limit");
	expect(detail.messages.at(-1)?.content).toBe("Search finished");
});
