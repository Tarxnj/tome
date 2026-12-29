import { messageResult } from "../../plugins/chat/server/message-receipts.js";
import { join } from "node:path";
import { writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { defineExtension, defineTool } from "@tome/agent";
import { getOrThrow } from "@tome/environments";
import { BACKGROUND_CONTEXT } from "@tome/kit/context";
import { fauxAssistantMessage, fauxToolCall, Type } from "@tome/ai";
import { expect, it, vi } from "vitest";
import { WorkspaceRuntime } from "../../src/workspace-runtime.js";
import { TomeDb } from "../../src/storage/database.js";
import { EventHub } from "../../src/http/websocket-events.js";
import { chatFolder } from "../../src/workers/workspace-isolation.js";
import { stepTelemetry } from "../../plugins/workspace/server/step-timing.js";
import { startServer, cleanups } from "./fixtures/test-server.js";

it.each(["worker", "unassigned"])("confines the %s session before the first model or file operation", async (mode) => {
	const { server, faux, dataDir } = await startServer();
	const id = 1;
	const db = await TomeDb.open(join(dataDir, "private"), true, id);
	cleanups.push(() => db.close());
	const events = new EventHub();
	cleanups.push(async () => {
		events.close();
	});
	const observed: unknown[] = [];
	const runtime = new WorkspaceRuntime({
		auth: server.auth,
		mcp: server.mcp,
		computer: server.computer,
		a2a: server.a2a,
		events,
		db,
		...(mode === "worker" && {
			session: {
				kind: "worker" as const,
				id,
				stream(event) {
					observed.push(event);
				},
				toolsChanged() {},
				telemetry: stepTelemetry(
					() => 0,
					() => {},
				),
			},
		}),
	});
	cleanups.push(() => runtime.close());
	await runtime.init();
	await db.updateSettings({ defaultProvider: "faux-a2a", defaultModel: "faux-1" });
	const agentId = "agent-tome";
	await db.updateAgent(agentId, { enabledTools: ["read"] });
	const chat = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	expect(chat.runtimeConversationId).toEqual(id);
	const folder = chatFolder(db.workspacesDir, id);
	await writeFile(join(folder, "input.txt"), "Selected folder");
	await writeFile(join(chatFolder(db.workspacesDir, id + 1), "input.txt"), "Other folder");
	let transcript = "";
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("read", { path: "input.txt" })], { stopReason: "toolUse" }),
		(ctx) => {
			transcript = JSON.stringify(ctx.messages);
			return fauxAssistantMessage("Read complete");
		},
	]);
	const receipt = await runtime.sendMessage(chat.id, { content: "Read the input" });
	const result = () => messageResult({ db, runtime }, chat.id, receipt.submissionId);
	if (mode === "worker") {
		await expect.poll(result).toMatchObject({ status: "done", content: "Read complete" });
		expect(transcript).toContain("Selected folder");
		expect(transcript).not.toContain("Other folder");
		expect(observed.length).toBeGreaterThan(0);
	} else {
		await expect
			.poll(result)
			.toMatchObject({ status: "error", content: expect.stringContaining("assigned conversation") });
		expect(faux.state.callCount).toBe(0);
	}
});

it("does not run a tool in the default workspace when the assigned profile disappears", async () => {
	const { server, faux } = await startServer();
	const { db, runtime } = server;
	await db.updateSettings({ askFirst: false });
	const agentId = "agent-tome";
	const chat = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const lookup = db.getAgent.bind(db);
	const profile = vi.spyOn(db, "getAgent");
	const read = vi
		.spyOn(server.computer, "readPage")
		.mockResolvedValue({ text: "Wrong screen", url: "about:blank", title: "" });
	faux.setResponses([
		() => {
			profile.mockImplementation(async (id, channelId) => (id === agentId ? undefined : lookup(id, channelId)));
			return fauxAssistantMessage([fauxToolCall("computer_read", {}, { id: "read" })]);
		},
		fauxAssistantMessage("Tool refused."),
	]);
	try {
		const receipt = await runtime.sendMessage(chat.id, { content: "Read page" });
		await expect
			.poll(async () => (await runtime.store.getSubmission(receipt.submissionId))?.settlement)
			.toBeDefined();
		expect(read).not.toHaveBeenCalled();
	} finally {
		profile.mockRestore();
		read.mockRestore();
	}
});

it("keeps a folder's temporary files until the last project using that folder is removed", async () => {
	let scratch = "";
	const files = defineExtension({
		name: "scratch",
		tools: [
			defineTool({
				name: "scratch_file",
				description: "Create a temporary file",
				parameters: Type.Object({}),
				async execute(_args, api) {
					if (!api.env) throw new Error("Expected project folder");
					scratch = getOrThrow(await api.env.createTempFile(undefined, BACKGROUND_CONTEXT));
					return { output: [] };
				},
			}),
		],
	});
	const {
		server: { runtime, db },
		faux,
		api,
	} = await startServer(false, { extensions: [files] });
	await db.updateSettings({ askFirst: false });
	await db.changeTools("agent-tome", { scratch_file: true });
	const first = await db.createProject({ name: "Writing", enabledTools: ["scratch_file"] });
	const second = await db.createProject({ name: "Review", workspaceDir: first.workspaceDir });
	const chat = await runtime.createChannel({ agentId: first.id, approvalMode: "auto_approve" });
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("scratch_file", {})], { stopReason: "toolUse" }),
		fauxAssistantMessage("Done"),
	]);
	const receipt = await runtime.sendMessage(chat.id, { content: "Make scratch file" });
	await expect
		.poll(() => messageResult({ db, runtime }, chat.id, receipt.submissionId))
		.toMatchObject({ status: "done" });
	expect(existsSync(scratch)).toBe(true);
	const remove = async (id: string) => (await api(`/api/agents/${id}`, { method: "DELETE" })).status;
	expect(await remove(first.id)).toBe(200);
	expect(existsSync(scratch)).toBe(true);
	expect(await remove(second.id)).toBe(200);
	expect(existsSync(scratch)).toBe(false);
	expect(existsSync(first.workspaceDir)).toBe(true);
});
