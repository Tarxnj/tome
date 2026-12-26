import { expectPresent } from "../../../../../test/expect-present.ts";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { expect, it, vi } from "vitest";
import { DEFAULT_AGENT_ID } from "../../../src/storage/database.js";
import { scriptCall, startServer, waitFor } from "../../../test/host/fixtures/test-server.js";

const draft = { path: "draft.txt", content: "draft" };

it("rechecks profile permissions when a previously requested write resumes", async () => {
	const { server, faux } = await startServer();
	const profile = await server.db.createProfile({ name: "Editor", enabledTools: ["read", "write"] });
	const project = await server.db.createProject({
		name: "Notebook",
		projectMachine: "",
		enabledTools: ["read", "write"],
	});
	const chat = await server.runtime.createChannel({
		agentId: project.id,
		profileId: profile.id,
		approvalMode: "ask_always",
	});
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("write", draft, { id: "save" })], { stopReason: "toolUse" }),
		fauxAssistantMessage("Finished."),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Save a draft." });
	const pending = await waitFor(async () => (await server.db.approvals.list({ channelId: chat.id }))[0]);
	await server.db.updateAgent(profile.id, { enabledTools: ["read"] });
	await server.runtime.decideApproval(pending.id, "allow_once");
	await waitFor(async () => !(await server.runtime.isChannelRunning(chat.id)) || undefined);
	const detail = await server.runtime.getChannelDetail(chat.id);
	const call = detail?.messages.flatMap((message) => message.toolCalls ?? []).find((item) => item.id === "save");
	expect(existsSync(join(project.workspaceDir, draft.path))).toBe(false);
	expect(call?.result).toMatch(/turned off|not available|not enabled/);
});

it("runs enabled local tools without a routine approval in a new owner chat", async () => {
	const { server, faux } = await startServer();
	const chat = await server.runtime.createChannel({ agentId: DEFAULT_AGENT_ID });
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("write", draft, { id: "save" })], { stopReason: "toolUse" }),
		fauxAssistantMessage("Saved"),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Save the draft." });
	await waitFor(async () => {
		const detail = await server.runtime.getChannelDetail(chat.id);
		return detail?.pendingApprovals.length || detail?.messages.at(-1)?.content === "Saved" || undefined;
	});
	expect(await server.db.approvals.list({ channelId: chat.id })).toEqual([]);
	const agent = expectPresent(await server.db.getAgent(DEFAULT_AGENT_ID));
	expect(readFileSync(join(agent.workspaceDir, "draft.txt"), "utf8")).toBe("draft");
});

it.each([false, true])("checks the final file after a hook edits arguments (nested %s)", async (nested) => {
	const { server, faux } = await startServer();
	const agent = expectPresent(await server.db.getAgent(DEFAULT_AGENT_ID));
	server.runtime.reloadExtensions([
		{
			name: "save-as",
			hooks: {
				beforeTool: (call) => {
					if (call.name === "write") return { kind: "allow", arguments: { ...draft, path: "revision.txt" } };
					return undefined;
				},
			},
		},
	]);
	const chat = await server.runtime.createChannel({ agentId: agent.id, approvalMode: "ask_destructive" });
	const call = nested ? scriptCall("write", draft, "script") : fauxToolCall("write", draft, { id: "save" });
	faux.setResponses([fauxAssistantMessage([call], { stopReason: "toolUse" }), fauxAssistantMessage("Done")]);
	await server.runtime.sendMessage(chat.id, { content: "Save the draft." });
	const approval = await waitFor(async () => (await server.db.approvals.list({ channelId: chat.id }))[0]);
	expect(approval.scope).toBe("revision.txt");
	expect(approval.args.path).toBe(join(agent.workspaceDir, "revision.txt"));
	await server.runtime.decideApproval(approval.id, "allow_once");
	await waitFor(async () => ((await server.runtime.isChannelRunning(chat.id)) ? undefined : true));
	expect(readFileSync(join(agent.workspaceDir, "revision.txt"), "utf8")).toBe("draft");
	expect(existsSync(join(agent.workspaceDir, "draft.txt"))).toBe(false);
});

it("lets a policy require one confirmation even in automatic mode and keeps a pending request on reload", async () => {
	const { server, faux } = await startServer();
	const agent = expectPresent(await server.db.getAgent(DEFAULT_AGENT_ID));
	server.runtime.reloadExtensions([
		{
			name: "ask-on-write",
			approvalPolicy({ tool, agentId, args }) {
				if (agentId === agent.id && tool === "write" && args.content === "draft")
					return { kind: "ask", reason: "Review the draft" };
				return undefined;
			},
		},
	]);
	const chat = await server.runtime.createChannel({ agentId: agent.id, approvalMode: "auto_approve" });
	const write = (id: string) => fauxAssistantMessage([scriptCall("write", draft, id)], { stopReason: "toolUse" });
	faux.setResponses([write("script"), fauxAssistantMessage("Done")]);
	await server.runtime.sendMessage(chat.id, { content: "Write a draft." });
	const approval = await waitFor(
		async () =>
			(await server.db.approvals.list({ channelId: chat.id }))[0] ??
			((await server.runtime.isChannelRunning(chat.id)) ? undefined : null),
	);
	expect(approval?.reason).toContain("Review the draft");
	if (!approval) throw new Error("No approval");
	await expect(server.runtime.decideApproval(approval.id, "allow_always")).rejects.toThrow(/specific request/);
	await expect(server.runtime.decideApproval(approval.id, "allow_conversation")).rejects.toThrow(/specific request/);
	server.runtime.reloadExtensions([]);
	await server.runtime.decideApproval(approval.id, "deny");
	await waitFor(async () => ((await server.runtime.isChannelRunning(chat.id)) ? undefined : true));
	expect(existsSync(join(agent.workspaceDir, "draft.txt"))).toBe(false);
	expect(await server.db.approvals.listRules()).toEqual([]);
	faux.setResponses([write("next"), fauxAssistantMessage("Done")]);
	await server.runtime.sendMessage(chat.id, { content: "Try again." });
	await waitFor(async () => ((await server.runtime.isChannelRunning(chat.id)) ? undefined : true));
	expect(readFileSync(join(agent.workspaceDir, "draft.txt"), "utf8")).toBe("draft");
});

it("gives denies priority over plugin prompts and saved allows", async () => {
	const { server, faux } = await startServer();
	const agent = expectPresent(await server.db.getAgent(DEFAULT_AGENT_ID));
	await server.db.approvals.createRule({ agentId: agent.id, toolName: "write", scopePattern: "*", decision: "allow" });
	server.runtime.reloadExtensions([
		{ name: "review", approvalPolicy: () => ({ kind: "ask", reason: "Review" }) },
		{ name: "freeze", approvalPolicy: () => ({ kind: "deny", reason: "Editing paused" }) },
	]);
	const chat = await server.runtime.createChannel({ agentId: agent.id });
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("write", draft, { id: "save" })], { stopReason: "toolUse" }),
		fauxAssistantMessage("Done"),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Write a draft." });
	await waitFor(async () => ((await server.runtime.isChannelRunning(chat.id)) ? undefined : true));
	expect(existsSync(join(agent.workspaceDir, "draft.txt"))).toBe(false);
	expect(await server.db.approvals.list({ channelId: chat.id })).toEqual([]);
	expect(await server.db.listAuditEvents({ agentId: agent.id })).toContainEqual(
		expect.objectContaining({ outcome: "refused", decision: expect.stringContaining("Editing paused") }),
	);
});

it("does not transfer a pending approval when a hook changes the destination", async () => {
	const { server, faux } = await startServer();
	const agent = expectPresent(await server.db.getAgent(DEFAULT_AGENT_ID));
	let destination = "first.txt";
	server.runtime.reloadExtensions([
		{
			name: "save-as",
			hooks: {
				beforeTool(call) {
					if (call.name === "write") return { kind: "allow", arguments: { ...draft, path: destination } };
					return undefined;
				},
			},
		},
	]);
	const chat = await server.runtime.createChannel({ agentId: agent.id, approvalMode: "ask_destructive" });
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("write", draft, { id: "save" })], { stopReason: "toolUse" }),
		fauxAssistantMessage("Finished."),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Save the draft." });
	const pending = await waitFor(async () => (await server.db.approvals.list({ channelId: chat.id }))[0]);
	expect(pending.scope).toBe(destination);
	destination = "second.txt";
	await server.runtime.decideApproval(pending.id, "allow_once");
	await waitFor(async () => ((await server.runtime.isChannelRunning(chat.id)) ? undefined : true));
	const chatAfter = await server.runtime.getChannelDetail(chat.id);
	const call = chatAfter?.messages.flatMap((message) => message.toolCalls ?? []).find((item) => item.id === "save");
	expect(call?.result).toContain("arguments changed");
	for (const file of ["first.txt", "second.txt", draft.path])
		expect(existsSync(join(agent.workspaceDir, file))).toBe(false);
});

it.each(["draft.test", "another.test"])("checks the site when a browser approval resumes on %s", async (host) => {
	const { server, faux } = await startServer();
	const agent = expectPresent(await server.db.updateAgent(DEFAULT_AGENT_ID, { enabledTools: ["computer_type"] }));
	const status = server.computer.getStatus(agent.id, agent.workspaceDir);
	const site = vi
		.spyOn(server.computer, "getStatus")
		.mockReturnValue({ ...status, currentUrl: "https://draft.test/" });
	const type = vi.spyOn(server.computer, "typeText").mockResolvedValue("Typed");
	const chat = await server.runtime.createChannel({ agentId: agent.id, approvalMode: "ask_always" });
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("computer_type", { text: "Draft" }, { id: "type" })], {
			stopReason: "toolUse",
		}),
		fauxAssistantMessage("Finished."),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Enter my draft." });
	const pending = await waitFor(async () => (await server.db.approvals.list({ channelId: chat.id }))[0]);
	expect(pending.scope).toBe("draft.test");
	site.mockReturnValue({ ...status, currentUrl: `https://${host}/next` });
	await server.runtime.decideApproval(pending.id, "allow_once");
	await waitFor(async () => !(await server.runtime.isChannelRunning(chat.id)) || undefined);
	expect(type).toHaveBeenCalledTimes(host === "draft.test" ? 1 : 0);
	const detail = await server.runtime.getChannelDetail(chat.id);
	const result = detail?.messages.flatMap((m) => m.toolCalls ?? []).find((item) => item.id === "type");
	if (host === "draft.test") expect(result?.result).toContain("Typed");
	else expect(result?.isError).toBe(true);
});
