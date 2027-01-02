import { expect, it, vi } from "vitest";
import { contentText, fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { useChatHost } from "../../../test/support/chat-host.js";
import { toolTurn } from "../../../test/support/tool-turn.js";

const { start } = useChatHost();
const post = (body: object) => ({ method: "POST", body: JSON.stringify(body) });
const report = "/api/host-modules/workspace";

async function setup() {
	const host = await start();
	const chat = await host.live.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
	const access = `/api/channels/${chat.id}/device-work`;
	expect((await host.call(access, post({ action: "grant" }))).ok).toBe(true);
	const invoke = async (args: Parameters<typeof toolTurn>[3]) => toolTurn(host, chat.id, "manage_plugin", args);
	const inspect = async (plugin: string) =>
		JSON.parse((await toolTurn(host, chat.id, "inspect_tome", { plugin })).text);
	return { ...host, chat, access, invoke, inspect };
}

it("reports the real outcome to the next model call and accepts a corrected plugin within the same turn", async () => {
	const { live, chat, faux, call } = await setup();
	const attempts: string[] = [];
	const failed: boolean[] = [];
	const create = (name: string, id: string) =>
		fauxAssistantMessage(
			[
				fauxToolCall(
					"manage_plugin",
					{
						action: "create",
						plugin: "weather",
						source: `export default {name:"${name}"}`,
					},
					{ id },
				),
			],
			{ stopReason: "toolUse" },
		);
	faux.setResponses([
		create("wrong", "one"),
		(context) => {
			const result = context.messages.findLast((m) => m.role === "toolResult" && m.toolName === "manage_plugin");
			attempts.push(contentText(result?.content ?? []));
			failed.push(result?.role === "toolResult" && !!result.isError);
			return create("weather", "two");
		},
		(context) => {
			const result = context.messages.findLast((m) => m.role === "toolResult" && m.toolName === "manage_plugin");
			attempts.push(contentText(result?.content ?? []));
			failed.push(result?.role === "toolResult" && !!result.isError);
			return fauxAssistantMessage("Finished.");
		},
	]);
	await live.runtime.sendMessage(chat.id, { content: "Make the weather plugin." });
	await expect.poll(async () => live.runtime.isChannelRunning(chat.id), { timeout: 10000 }).toBe(false);
	expect(failed).toEqual([true, false]);
	const first = JSON.parse(attempts[0] ?? "null");
	expect(first).toMatchObject({ state: "failed", reason: "rejected", detail: expect.stringMatching(/name/) });
	const second = JSON.parse(attempts[1] ?? "null");
	expect(second).toMatchObject({ state: "applied", moduleId: expect.stringMatching(/^[0-9a-f]{64}$/) });
	expect(await (await call("/api/host-modules")).json()).toMatchObject([
		{ id: second.moduleId, enabled: true, revision: second.revision },
	]);
});

it("builds a scoped TSX workspace without importing host files and associates desktop feedback with its current revision", async () => {
	const { invoke, call, inspect, live } = await setup();
	const project = await live.db.createProject({ name: "Garden", projectMachine: "" });
	const workspace = {
		projectId: project.id,
		source: "export default ({React}) => ({AbovePrompt: () => <em>In the garden</em>})",
	};
	const args = { plugin: "garden", workspace };
	const validated = await invoke({ ...args, action: "validate" });
	expect(validated.isError, validated.text).toBe(false);
	expect(await (await call("/api/host-modules")).json()).toEqual([]);
	const result = await invoke({ ...args, action: "create" });
	expect(result.isError, result.text).toBe(false);
	const { moduleId, revision, state } = JSON.parse(result.text);
	expect(state).toBe("applied");
	expect(revision).toBe(JSON.parse(validated.text).revision);
	const views = await (await call("/api/extension-views")).json();
	expect(views.workspaces).toMatchObject([
		{ name: "garden", projectId: project.id, source: expect.stringContaining("React.createElement") },
	]);
	const issue = {
		name: "garden",
		revision: views.revision,
		state: "failed",
		phase: "render",
		kind: "TypeError",
		line: 3,
		column: 42,
	};
	expect((await call(report, post({ ...issue, message: "private text" }))).status).toBe(400);
	expect((await call(report, post(issue))).ok).toBe(true);
	expect((await call(report, post({ name: "garden", revision: views.revision, state: "loaded" }))).ok).toBe(true);
	expect((await inspect(moduleId)).workspaceCheck).toMatchObject({
		state: "failed",
		phase: "render",
		kind: "TypeError",
		line: 3,
		column: 42,
	});
	const next = await invoke({
		action: "update",
		plugin: moduleId,
		workspace: { source: workspace.source.replace("garden", "forest") },
	});
	expect(JSON.parse(next.text).state).toBe("applied");
	expect((await call(report, post(issue))).status).toBe(409);
	const selected = await (await call("/api/extension-views")).json();
	expect((await call(report, post({ name: "garden", revision: selected.revision, state: "loaded" }))).ok).toBe(true);
	expect((await inspect(moduleId)).workspaceCheck).toEqual({ state: "loaded" });
	const change = await invoke({
		action: "update",
		plugin: moduleId,
		workspace: { source: 'import x from "./local"; export default x' },
	});
	expect(change.isError).toBe(true);
	expect(change.text).toContain("workspace API");
	expect((await inspect(moduleId)).revision).toBe(JSON.parse(next.text).revision);
	expect((await invoke({ ...args, action: "create", source: "export default {}" })).isError).toBe(true);
});

it("stops an in-progress live change if the owner revokes access before publication", async () => {
	const { invoke, access, live, call } = await setup();
	const original = live.runtime.changeModules.bind(live.runtime);
	const started = Promise.withResolvers<void>();
	const resume = Promise.withResolvers<void>();
	using _gate = vi.spyOn(live.runtime, "changeModules").mockImplementation(async (...args) => {
		started.resolve();
		await resume.promise;
		await original(...args);
	});
	const pending = invoke({ action: "create", plugin: "counter", source: 'export default {name:"counter"}' });
	try {
		await started.promise;
		expect((await call(access, post({ action: "revoke" }))).ok).toBe(true);
	} finally {
		resume.resolve();
	}
	const result = await pending;
	expect(result.isError).toBe(true);
	expect(live.runtime.extensionNames).not.toContain("counter");
	expect(await (await call(access)).json()).toMatchObject({ granted: false, changes: [] });
});
