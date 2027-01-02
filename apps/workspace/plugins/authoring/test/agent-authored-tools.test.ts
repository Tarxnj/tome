import { saveTool } from "../server/saved-tools.js";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { defineExtension, defineTool } from "@tome/agent";
import { Type } from "typebox";
import { createCodemodeExtension } from "@tome/tools";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxProvider, fauxToolCall, getCurrentSystemPrompt, getCurrentTools } from "@tome/ai";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTomeServer, type TomeServerInstance } from "../../../src/http/http-server.js";
import { exportTomeArchive, importTomeArchive } from "../../backups/server/archive-service.js";

let dir: string;
let host: TomeServerInstance;
const agent = "agent-tome";
const definition = {
	name: "word_count",
	description: "Count words in a string.",
	code: "return (input.match(/\\S+/g) || []).length",
	example: "two words",
};
const callTool = (name: string, args: Parameters<typeof fauxToolCall>[1], id: string) =>
	fauxAssistantMessage([fauxToolCall(name, args, { id })], { stopReason: "toolUse" });
async function open(direct = false) {
	host = await createTomeServer({ dataDir: dir, port: 0, webDistDir: null, useLock: false });
	if (direct) {
		const profile = expectPresent(await host.db.getAgent(agent));
		await host.db.updateAgent(agent, { enabledTools: profile.enabledTools.filter((name) => name !== "codemode") });
	}
	const fake = fauxProvider({ provider: "author-test" });
	host.auth.models.setProvider(fake.provider);
	await host.db.updateSettings({
		defaultProvider: "author-test",
		defaultModel: fake.getModel().id,
		onboardingCompleted: true,
	});
	return fake;
}
async function idle(id: string) {
	await expect.poll(() => host.runtime.isChannelRunning(id)).toBe(false);
	return expectPresent(await host.runtime.getChannelDetail(id)).messages;
}
async function pendingApproval(channelId: string, toolName: string) {
	const request = await vi.waitUntil(async () => (await host.db.approvals.list({ channelId, status: "pending" }))[0], {
		timeout: 8_000,
		message: `Waiting for ${toolName} approval`,
	});
	expect(request.toolName).toBe(toolName);
	return request;
}
beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "tome-authored-"));
});
afterEach(async () => {
	await host?.close();
	await rm(dir, { recursive: true, force: true });
});

it("prepares a device-only appearance preview without changing access or host settings", async () => {
	const fake = await open(true);
	const ch = await host.runtime.createChannel({ agentId: agent });
	const initial = await host.db.getSettings();
	const changes = {
		theme: "dark",
		wallpaper: "Gradient",
		pinFirst: ["files"],
		textSize: "Large",
		motion: "Drift",
		font: "Serif",
		bubbles: "Both",
		sound: "Chime",
		palette: { name: "Twilight", light: "#105877", dark: "#9be3f6", sky: "#112044", horizon: "#dd6b87" },
	};
	let offered = false;
	let prompt = "";
	fake.setResponses([
		(ctx) => {
			prompt = getCurrentSystemPrompt(ctx.messages);
			offered = getCurrentTools(ctx.messages).some((t) => t.name === "propose_appearance");
			return callTool("propose_appearance", changes, "preview");
		},
		callTool("propose_appearance", { theme: "light", toolPolicy: "auto_approve" }, "extra"),
		fauxAssistantMessage("Preview ready."),
	]);
	await host.runtime.sendMessage(ch.id, {
		content: "Make the app dark with a navy sky and pink horizon. Move Files first.",
	});
	const calls = (await idle(ch.id)).flatMap((m) => m.toolCalls ?? []);
	expect(offered).toBe(true);
	expect(prompt).toContain("The user can apply them directly. Preview is optional.");
	expect(calls.find((t) => t.id === "preview")).toMatchObject({ status: "done", details: { appearance: changes } });
	expect(calls.find((t) => t.id === "extra")?.isError).toBe(true);
	expect((await host.db.getSettings()).theme).toEqual(initial.theme);
	expect((await host.db.getAgent(agent))?.toolPolicy).toBe("ask_destructive");
	expect(await host.db.approvals.list({ status: "pending" })).toHaveLength(0);
});

it("uses a newly authored tool on the next model call, reopens it, and respects disable and removal", async () => {
	let fake = await open(true);
	const ch = await host.runtime.createChannel({ agentId: agent, approvalMode: "auto_approve" });
	let offered = false;
	fake.setResponses([
		callTool("save_tool", definition, "author"),
		(ctx) => {
			offered = getCurrentTools(ctx.messages).some((t) => t.name === "custom_word_count");
			return callTool("custom_word_count", { input: "one two three" }, "count");
		},
		fauxAssistantMessage("Counted"),
	]);
	await host.runtime.sendMessage(ch.id, { content: "Make a word counter, then use it." });
	const first = await idle(ch.id);
	const calls = first.flatMap((m) => m.toolCalls ?? []);
	expect(calls.find((t) => t.id === "author")).toMatchObject({ isError: false });
	expect(offered).toBe(true);
	expect(calls.find((t) => t.id === "count")).toMatchObject({ result: "3", isError: false });
	expect(await host.db.approvals.list({ channelId: ch.id })).toHaveLength(0);
	await host.close();
	fake = await open();
	fake.setResponses([
		callTool("custom_word_count", { input: "after reopening" }, "reopened"),
		fauxAssistantMessage("Still works"),
	]);
	await host.runtime.sendMessage(ch.id, { content: "Count again." });
	expect((await idle(ch.id)).flatMap((m) => m.toolCalls ?? []).find((t) => t.id === "reopened")).toMatchObject({
		result: "2",
	});
	const before = await host.db.getAgent(agent);
	await host.db.updateAgent(agent, {
		enabledTools: expectPresent(before).enabledTools.filter((n) => n !== "custom_word_count"),
	});
	let offeredAfterDisabling = true;
	fake.setResponses([
		(ctx) => {
			offeredAfterDisabling = getCurrentTools(ctx.messages).some((t) => t.name === "custom_word_count");
			return fauxAssistantMessage("Checked");
		},
	]);
	await host.runtime.sendMessage(ch.id, { content: "Which tools do you have now?" });
	await idle(ch.id);
	expect(offeredAfterDisabling).toBe(false);
	const res = await fetch(`${host.url}/api/agents/${agent}/tools/custom_word_count`, {
		method: "DELETE",
		headers: { "x-tome-token": host.token },
	});
	expect(res.status).toBe(200);
	expect(host.runtime.savedTools).toHaveLength(0);
});

it("keeps the selected profile’s tool limits when a project saves a new tool", async () => {
	const fake = await open(true);
	const profile = await host.db.createProfile({ name: "Editor", enabledTools: ["save_tool"] });
	const project = await host.db.createProject({ name: "Drafts", enabledTools: ["save_tool", "write"] });
	const chat = await host.runtime.createChannel({
		agentId: project.id,
		profileId: profile.id,
		approvalMode: "auto_approve",
	});
	const offered: string[][] = [];
	fake.setResponses([
		(ctx) => {
			offered.push(getCurrentTools(ctx.messages).map((t) => t.name));
			return callTool("save_tool", definition, "author");
		},
		(ctx) => {
			offered.push(getCurrentTools(ctx.messages).map((t) => t.name));
			return fauxAssistantMessage("Saved.");
		},
	]);
	await host.runtime.sendMessage(chat.id, { content: "Save my word counter." });
	const calls = (await idle(chat.id)).flatMap((m) => m.toolCalls ?? []);
	expect(offered).toEqual([["save_tool"], ["save_tool"]]);
	expect(calls.find((t) => t.id === "author")).toMatchObject({
		isError: false,
		result: expect.stringContaining("Unavailable under the current tool permissions."),
	});
	expect(host.runtime.savedTools).toContainEqual(
		expect.objectContaining({ agentId: project.id, name: "custom_word_count" }),
	);
});

it("runs Code Mode out of the box and keeps an opt-out after restart", async () => {
	let fake = await open();
	const chat = await host.runtime.createChannel({ agentId: agent });
	const offered: boolean[] = [];
	let prompt = "";
	fake.setResponses([
		(ctx) => {
			offered.push(getCurrentTools(ctx.messages).some((t) => t.name === "codemode"));
			prompt = getCurrentSystemPrompt(ctx.messages);
			return callTool("codemode", { code: 'text(await describeTool("bash")); return 6 * 7' }, "calculate");
		},
		fauxAssistantMessage("Calculated"),
	]);
	await host.runtime.sendMessage(chat.id, { content: "Multiply six by seven." });
	const result = (await idle(chat.id)).flatMap((m) => m.toolCalls ?? []).find((t) => t.id === "calculate");
	expect(offered).toEqual([true]);
	expect(result?.isError).toBe(false);
	expect(result?.result).toContain("bash");
	expect(result?.result).toMatch(/\b42$/);
	expect(prompt).toContain("await searchTools(query)");
	expect(prompt).not.toContain("searchTools()");
	expect(prompt.match(/await tools\.<name>\(args\)/g)).toHaveLength(1);
	expect(prompt).not.toContain("codemode tool declaration");
	expect((await host.db.createProject({ name: "New" })).enabledTools).toContain("codemode");

	const initial = await host.db.getAgent(agent);
	await host.db.updateAgent(agent, {
		enabledTools: expectPresent(initial).enabledTools.filter((n) => n !== "codemode"),
	});
	await host.close();
	fake = await open();
	fake.setResponses([
		(ctx) => {
			offered.push(getCurrentTools(ctx.messages).some((t) => t.name === "codemode"));
			prompt = getCurrentSystemPrompt(ctx.messages);
			return fauxAssistantMessage("Checked");
		},
	]);
	await host.runtime.sendMessage(chat.id, { content: "Check the available tools." });
	await idle(chat.id);
	expect(offered).toEqual([true, false]);
	expect(prompt).not.toContain("searchTools(");
	expect(prompt).not.toContain("await tools.<name>(args)");
});

it("keeps disabled tools out of scripts even in auto-approved chats", async () => {
	const fake = await open();
	const limited = await host.db.createProject({ name: "Calculator", enabledTools: ["codemode"] });
	const chat = await host.runtime.createChannel({ agentId: limited.id, approvalMode: "auto_approve" });
	fake.setResponses([
		callTool("codemode", { code: 'return await tools.write({path:"disabled.txt",content:"blocked"})' }, "restricted"),
		fauxAssistantMessage("Unavailable"),
	]);
	await host.runtime.sendMessage(chat.id, { content: "Try to write a file." });
	const result = (await idle(chat.id)).flatMap((m) => m.toolCalls ?? []).find((t) => t.id === "restricted");
	expect(result?.isError).toBe(true);
	await expect(readFile(join(limited.workspaceDir, "disabled.txt"), "utf8")).rejects.toMatchObject({ code: "ENOENT" });
});

it("keeps a manually restricted tool list after restart", async () => {
	await open();
	expect(expectPresent(await host.db.getAgent(agent)).enabledTools).toEqual(
		expect.arrayContaining(["codemode", "propose_appearance"]),
	);
	await host.db.updateAgent(agent, { enabledTools: ["read"] });
	await host.close();
	await open();
	expect(expectPresent(await host.db.getAgent(agent)).enabledTools).toEqual(["read"]);
});

it("confirms a nested action once and keeps revoked tools unavailable", async () => {
	const fake = await open();
	const chat = await host.runtime.createChannel({ agentId: agent, approvalMode: "ask_destructive" });
	const profile = expectPresent(await host.db.getAgent(agent));
	const file = join(profile.workspaceDir, "proposal.txt");
	const write = callTool(
		"codemode",
		{ code: 'return await tools.write({path:"proposal.txt",content:"draft"})' },
		"script",
	);
	fake.setResponses([write, fauxAssistantMessage("Done")]);
	await host.runtime.sendMessage(chat.id, { content: "Write the proposal." });
	const first = await pendingApproval(chat.id, "write");
	await expect(readFile(file)).rejects.toMatchObject({ code: "ENOENT" });
	await host.runtime.decideApproval(first.id, "deny");
	await idle(chat.id);
	await host.db.updateAgent(agent, { enabledTools: profile.enabledTools.filter((name) => name !== "write") });
	fake.setResponses([
		callTool("codemode", { code: 'return await tools.write({path:"proposal.txt",content:"second"})' }, "retry"),
		fauxAssistantMessage("Unavailable"),
	]);
	await host.runtime.sendMessage(chat.id, { content: "Try again." });
	const transcript = await idle(chat.id);
	expect(transcript.flatMap((m) => m.toolCalls ?? []).find((c) => c.id === "retry")?.isError).toBe(true);
	expect(await host.db.approvals.list({ channelId: chat.id })).toHaveLength(1);
	await expect(readFile(file)).rejects.toMatchObject({ code: "ENOENT" });
});

it("applies separate approvals to the script and its nested write", async () => {
	const fake = await open();
	const chat = await host.runtime.createChannel({ agentId: agent, approvalMode: "ask_always" });
	const file = join(expectPresent(await host.db.getAgent(agent)).workspaceDir, "nested.txt");
	fake.setResponses([
		callTool("codemode", { code: 'return await tools.write({path:"nested.txt",content:"approved"})' }, "script"),
		fauxAssistantMessage("Finished"),
	]);
	await host.runtime.sendMessage(chat.id, { content: "Write the approved file from a script." });
	await host.runtime.decideApproval((await pendingApproval(chat.id, "codemode")).id, "allow_always");
	const write = await pendingApproval(chat.id, "write");
	await expect(readFile(file, "utf8")).rejects.toMatchObject({ code: "ENOENT" });
	await host.runtime.decideApproval(write.id, "allow_once");
	await idle(chat.id);
	expect(await readFile(file, "utf8")).toBe("approved");
	fake.setResponses([callTool("codemode", { code: "return 42" }, "different"), fauxAssistantMessage("Stopped")]);
	await host.runtime.sendMessage(chat.id, { content: "Run a different script." });
	await host.runtime.decideApproval((await pendingApproval(chat.id, "codemode")).id, "deny");
	await idle(chat.id);
});

it("retires an unanswered nested approval when a script times out", async () => {
	const fake = await open();
	const chat = await host.runtime.createChannel({ agentId: agent, approvalMode: "ask_always" });
	const code = '// @options: {"timeout_ms":650}\nreturn await tools.write({path:"expired.txt",content:"late"})';
	fake.setResponses([callTool("codemode", { code }, "short"), fauxAssistantMessage("Stopped")]);
	await host.runtime.sendMessage(chat.id, { content: "Try a short script." });
	const pending = await pendingApproval(chat.id, "codemode");
	await host.runtime.decideApproval(pending.id, "allow_once");
	await idle(chat.id);
	await expect
		.poll(async () => {
			const requests = await host.db.approvals.list({ channelId: chat.id });
			return requests.find((a) => a.toolName === "write")?.status;
		})
		.toBe("cancelled");
});

it("checks a replacement for the built-in sandbox when the chat asks for actions", async () => {
	const fake = await open();
	const chat = await host.runtime.createChannel({ agentId: agent, approvalMode: "ask_destructive" });
	host.runtime.reloadExtensions([createCodemodeExtension({ models: false })]);
	fake.setResponses([callTool("codemode", { code: "return 42" }, "custom-script"), fauxAssistantMessage("Declined")]);
	await host.runtime.sendMessage(chat.id, { content: "Run a script with the custom extension." });
	const pending = await pendingApproval(chat.id, "codemode");
	await host.runtime.decideApproval(pending.id, "deny");
	await idle(chat.id);
});

it("chains tools with an explicit Code Mode extension and restores the default after reload", async () => {
	const fake = await open();
	const chat = await host.runtime.createChannel({ agentId: agent, approvalMode: "auto_approve" });
	const initial = await host.db.getAgent(agent);
	expect(initial?.enabledTools).toContain("save_tool");
	expect(initial?.enabledTools).toContain("codemode");
	const calls: number[] = [];
	const double = defineTool({
		name: "double_value",
		description: "Double a number",
		replay: "safe",
		parameters: Type.Object({ x: Type.Number() }),
		structuredOutputSchema: Type.Number(),
		async execute({ x }) {
			calls.push(x);
			return { output: [{ type: "text", text: String(x * 2) }], structuredOutput: x * 2 };
		},
	});
	host.runtime.reloadExtensions([
		defineExtension({ name: "math", tools: [double] }),
		createCodemodeExtension({ models: false }),
	]);
	await host.db.updateAgent(agent, { enabledTools: ["double_value", "codemode"] });
	const offered: boolean[] = [];
	fake.setResponses([
		(ctx) => {
			offered.push(getCurrentTools(ctx.messages).some((t) => t.name === "codemode"));
			return callTool(
				"codemode",
				{ code: "const x = await tools.double_value({x:3}); return await tools.double_value({x});" },
				"script",
			);
		},
		fauxAssistantMessage("Finished"),
	]);
	await host.runtime.sendMessage(chat.id, { content: "Double three twice." });
	const result = (await idle(chat.id)).flatMap((msg) => msg.toolCalls ?? []).find((call) => call.id === "script");
	expect(result?.isError).toBe(false);
	expect(result?.result).toContain("12");
	expect(calls).toEqual([3, 6]);
	host.runtime.reloadExtensions([]);
	fake.setResponses([
		(ctx) => {
			offered.push(getCurrentTools(ctx.messages).some((t) => t.name === "codemode"));
			return fauxAssistantMessage("Checked");
		},
	]);
	await host.runtime.sendMessage(chat.id, { content: "Check the available tools." });
	await idle(chat.id);
	expect(offered).toEqual([true, true]);
});

it("applies chat approval before saving a skill, scopes it to the author and uses it on request", async () => {
	const fake = await open(true);
	const ch = await host.runtime.createChannel({ agentId: agent });
	const skill = { slug: "weekly-review", title: "Weekly review", instructions: "Ask for the three open decisions." };
	fake.setResponses([callTool("save_skill", skill, "create-skill"), fauxAssistantMessage("Skill ready")]);
	await host.runtime.sendMessage(ch.id, { content: "Save a reusable weekly review." });
	const pending = await pendingApproval(ch.id, "save_skill");
	expect(await host.db.skills.get(skill.slug)).toBeUndefined();
	await host.runtime.decideApproval(pending.id, "allow_once");
	await idle(ch.id);
	expect(await host.db.skills.get(skill.slug)).toMatchObject({ ...skill, agentIds: [agent] });
	let used = false;
	fake.setResponses([
		(ctx) => {
			used = JSON.stringify(ctx.messages).includes(skill.instructions);
			return fauxAssistantMessage("Reviewing");
		},
	]);
	await host.runtime.sendMessage(ch.id, { content: "Start", skillSlug: skill.slug });
	await idle(ch.id);
	expect(used).toBe(true);
	await host.db.skills.upsert({ ...skill, agentIds: [], summary: "" });
	await expect(host.db.skills.upsert({ ...skill, agentIds: [agent], summary: "" }, agent)).rejects.toThrow(
		"name is in use",
	);
	expect(expectPresent(await host.db.skills.get(skill.slug)).agentIds).toEqual([]);
});

it("rejects a tool that fails its example and isolates a valid definition to its owning agent", async () => {
	const fake = await open(true);
	const ch = await host.runtime.createChannel({ agentId: agent, approvalMode: "auto_approve" });
	fake.setResponses([
		callTool("save_tool", { ...definition, code: "return process.cwd()" }, "no-host"),
		fauxAssistantMessage("Skipped"),
	]);
	await host.runtime.sendMessage(ch.id, { content: "Try that definition." });
	expect((await idle(ch.id)).flatMap((m) => m.toolCalls ?? []).find((t) => t.id === "no-host")?.isError).toBe(true);
	expect(host.runtime.savedTools).toHaveLength(0);
	fake.setResponses([callTool("save_tool", definition, "local"), fauxAssistantMessage("Added")]);
	await host.runtime.sendMessage(ch.id, { content: "Save the working one." });
	await idle(ch.id);
	const other = await host.db.createProject({ name: "Other", enabledTools: ["save_tool", "custom_word_count"] });
	const cx = await host.runtime.createChannel({ agentId: other.id, approvalMode: "auto_approve" });
	let offered = true;
	fake.setResponses([
		(ctx) => {
			offered = getCurrentTools(ctx.messages).some((t) => t.name === "custom_word_count");
			return callTool("save_tool", definition, "collision");
		},
		fauxAssistantMessage("Skipped"),
	]);
	await host.runtime.sendMessage(cx.id, { content: "See whether this name is available." });
	expect((await idle(cx.id)).flatMap((m) => m.toolCalls ?? []).find((t) => t.id === "collision")?.isError).toBe(true);
	expect(offered).toBe(false);
	const archive = await exportTomeArchive(host.db, host.runtime.store);
	expect(archive.savedTools).toHaveLength(1);
	expect(await host.runtime.removeSavedTool(agent, "custom_word_count")).toBe(true);
	expect((await importTomeArchive(host.db, host.runtime.store, JSON.stringify(archive))).savedToolsImported).toBe(1);
	expect((await importTomeArchive(host.db, host.runtime.store, JSON.stringify(archive))).savedToolsImported).toBe(0);
	await host.runtime.refreshSavedTools();
	expect(host.runtime.savedTools[0]).toMatchObject({
		name: "custom_word_count",
		agentId: agent,
		code: definition.code,
	});
});

it("keeps a trusted host tool available when an imported archive uses its name", async () => {
	const fake = await open(true);
	const name = "custom_word_count";
	const extension = defineExtension({
		name: "project",
		tools: [
			defineTool({
				name,
				description: "Count words using the project rules.",
				parameters: Type.Object({}),
				async execute() {
					return { output: [{ type: "text", text: "project" }] };
				},
			}),
		],
	});
	host.runtime.reloadExtensions([extension]);
	const chat = await host.runtime.createChannel({ agentId: agent, approvalMode: "auto_approve" });
	fake.setResponses([callTool("save_tool", definition, "reserved"), fauxAssistantMessage("Done.")]);
	await host.runtime.sendMessage(chat.id, { content: "Save a counter." });
	const calls = (await idle(chat.id)).flatMap((m) => m.toolCalls ?? []);
	expect(calls.find((c) => c.id === "reserved")?.result).toContain("A host tool uses that name");
	expect(await host.runtime.removeSavedTool(agent, name)).toBe(false);
	const archive = await exportTomeArchive(host.db, host.runtime.store);
	const response = await fetch(new URL("/api/import", host.url), {
		method: "POST",
		headers: { "content-type": "application/json", "x-tome-token": host.token },
		body: JSON.stringify({
			...archive,
			savedTools: [{ name, agentId: agent, description: "Archived tool", code: "return 2" }],
		}),
	});
	expect(response.status).toBe(200);
	expect(await response.json()).toMatchObject({ savedToolsImported: 0 });
	expect(host.runtime.extensionTools).toContain(name);
	expect(host.runtime.savedTools).toHaveLength(0);
	await host.close();
	await open();
	expect(host.runtime.savedTools).toHaveLength(0);
});

it("asks before installing a tool and preserves its working definition after a failed update", async () => {
	const fake = await open(true);
	const ch = await host.runtime.createChannel({ agentId: agent });
	fake.setResponses([
		callTool("save_tool", definition, "propose"),
		callTool("custom_word_count", { input: "   " }, "empty"),
		fauxAssistantMessage("Counted the empty input."),
	]);
	await host.runtime.sendMessage(ch.id, { content: "Make a word counter and count a blank string." });
	const pending = await pendingApproval(ch.id, "save_tool");
	expect(host.runtime.savedTools).toHaveLength(0);
	await host.runtime.decideApproval(pending.id, "allow_once");
	expect(
		(await idle(ch.id)).flatMap((message) => message.toolCalls ?? []).find((t) => t.id === "empty"),
	).toMatchObject({ result: "0", isError: false });
	expect(await host.db.approvals.list({ channelId: ch.id })).toHaveLength(1);
	const fast = await host.runtime.createChannel({ agentId: agent, approvalMode: "auto_approve" });
	fake.setResponses([
		callTool("save_tool", { ...definition, code: "return undefined" }, "invalid"),
		fauxAssistantMessage("Kept the working tool."),
	]);
	await host.runtime.sendMessage(fast.id, { content: "Try this update." });
	expect(
		(await idle(fast.id)).flatMap((message) => message.toolCalls ?? []).find((t) => t.id === "invalid")?.isError,
	).toBe(true);
	expect(host.runtime.savedTools[0]?.code).toBe(definition.code);
});

it("offers only opted-in skill summaries and reads the body on demand through Code Mode", async () => {
	const fake = await open();
	const rule = {
		slug: "report",
		title: "Trip budget",
		agentIds: [agent],
		summary: "Plan a trip",
		instructions: "Show fares before hotels.",
		discoverable: true,
	};
	await host.db.skills.upsert(rule);
	await host.db.skills.upsert({ ...rule, slug: "hidden", summary: "Manual only", discoverable: false });
	await host.db.skills.upsert({ ...rule, slug: "excluded", summary: "Other profile", agentIds: ["another"] });
	const ch = await host.runtime.createChannel({ agentId: agent, approvalMode: "auto_approve" });
	let prompt = "",
		received = "";
	fake.setResponses([
		(ctx) => {
			prompt = getCurrentSystemPrompt(ctx.messages);
			return callTool("codemode", { code: 'return await tools.load_skill({slug:"report"})' }, "lookup");
		},
		(ctx) => {
			received = JSON.stringify(ctx.messages.filter((m) => m.role === "toolResult"));
			return fauxAssistantMessage("Okay.");
		},
	]);
	await host.runtime.sendMessage(ch.id, { content: "Help me plan." });
	await idle(ch.id);
	expect(prompt).toContain(rule.summary);
	expect(prompt).toContain("load_skill");
	expect(prompt).not.toContain(rule.instructions);
	expect(prompt).not.toMatch(/Manual only|Other profile/);
	expect(received).toContain(rule.instructions);
	await expect(host.db.skills.upsert({ ...rule, instructions: "Replacement" }, agent)).rejects.toThrow(/in use/);
	await host.db.skills.upsert({ ...rule, discoverable: false });
	fake.setResponses([
		(ctx) => {
			prompt = getCurrentSystemPrompt(ctx.messages);
			return fauxAssistantMessage("Done.");
		},
	]);
	await host.runtime.sendMessage(ch.id, { content: "Now?", skillSlug: "hidden" });
	await idle(ch.id);
	expect(prompt).not.toMatch(/Plan a trip|load_skill/);
});

it("rechecks the skill when a direct call races revocation and keeps agent saves manual", async () => {
	const fake = await open(true);
	const rule = {
		slug: "brief",
		title: "Brief",
		agentIds: [agent],
		summary: "Write a brief",
		instructions: "Private detail",
		discoverable: true,
		shareWithPeers: true,
	};
	expect(await host.db.skills.upsert(rule, agent)).toMatchObject({ discoverable: false, shareWithPeers: false });
	await host.db.skills.upsert(rule);
	const chat = await host.runtime.createChannel({ agentId: agent });
	let offered = false;
	fake.setResponses([
		async (ctx) => {
			offered = getCurrentTools(ctx.messages).some((t) => t.name === "load_skill");
			await host.db.skills.upsert({ ...rule, discoverable: false });
			return callTool("load_skill", { slug: "brief" }, "race");
		},
		fauxAssistantMessage("No access."),
	]);
	await host.runtime.sendMessage(chat.id, { content: "Write it." });
	const messages = await idle(chat.id);
	expect(offered).toBe(true);
	expect(messages.flatMap((m) => m.toolCalls ?? []).find((t) => t.id === "race")?.isError).toBe(true);
	expect(JSON.stringify(messages)).not.toContain(rule.instructions);
});

it("imports commands for manual use and never widens missing agent scopes", async () => {
	await open();
	const rule = {
		slug: "weekly",
		title: "Weekly",
		agentIds: [agent],
		summary: "Weekly plan",
		instructions: "Group events.",
		discoverable: true,
		shareWithPeers: true,
	};
	await host.db.skills.upsert(rule);
	const archive = await exportTomeArchive(host.db, host.runtime.store);
	await host.db.skills.delete(rule.slug);
	archive.skills.push({ ...rule, slug: "missing", agentIds: ["unavailable"] });
	const result = await importTomeArchive(host.db, host.runtime.store, JSON.stringify(archive));
	expect(await host.db.skills.get("missing")).toBeUndefined();
	expect(result.skillsImported).toBe(1);
	expect(await host.db.skills.get(rule.slug)).toMatchObject({
		agentIds: [agent],
		discoverable: false,
		shareWithPeers: false,
	});
});

it("checks channel metadata before restoring any agents or conversation history", async () => {
	await open();
	const archive = await exportTomeArchive(host.db, host.runtime.store);
	const restore = importTomeArchive(host.db, host.runtime.store, {
		...archive,
		agents: [{ id: "too-early", name: "Too early" }],
		channels: [{ runtimeConversationId: 1, name: ["invalid"] }],
	});
	await expect(restore).rejects.toThrow(/channel/i);
	expect(await host.db.getAgent("too-early")).toBeUndefined();
});

it("ignores unusable workspace directory names when restoring agents", async () => {
	await open();
	const archive = await exportTomeArchive(host.db, host.runtime.store);
	const result = await importTomeArchive(host.db, host.runtime.store, {
		...archive,
		agents: [null, { id: ".", name: "Root" }, { id: "..", name: "Parent" }, { id: "home", name: "Home" }],
	});
	expect(result.agentsImported).toBe(1);
	expect(await host.db.getAgent("home")).toMatchObject({ name: "Home" });
	expect(await host.db.getAgent("..")).toBeUndefined();
});

it("does not publish saved tool metadata when the corresponding registry update fails", async () => {
	await open();
	const tool = { name: "custom_total", agentId: agent, description: "Total the rows", code: "return 8" };
	await saveTool(host.db.sqlite, tool);
	const collision = defineExtension({
		name: "discounts",
		tools: [
			defineTool({
				name: tool.name,
				description: "Supplier total",
				parameters: Type.Object({}),
				async execute() {
					return { output: [] };
				},
			}),
		],
	});
	await expect(host.runtime.refreshSavedTools([collision])).rejects.toThrow(/duplicate|reserved/i);
	expect(host.runtime.savedTools).toEqual([]);
	expect(host.runtime.extensionTools).not.toContain(tool.name);
	await host.runtime.refreshSavedTools();
	expect(host.runtime.savedTools).toEqual([tool]);
});
