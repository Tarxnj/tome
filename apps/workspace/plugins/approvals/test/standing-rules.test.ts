import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { expect, it } from "vitest";
import { startServer } from "../../../test/host/fixtures/test-server.js";
import { approvalScope } from "../server/policy.js";

it("rejects unusable Bash scopes and enforces an exact command denial", async () => {
	const { api, server, faux } = await startServer();
	const deny = (scopePattern: string) =>
		api("/api/approval-rules", {
			method: "POST",
			body: JSON.stringify({ toolName: "bash", scopePattern, decision: "deny" }),
		});
	for (const pattern of [" git ", "python3", "git status", "/usr/bin/git", "git *"]) {
		expect((await deny(pattern)).status, pattern).toBe(400);
	}
	expect(await server.db.approvals.listRules()).toEqual([]);
	const args = { command: "git --version" };
	const scope = approvalScope("bash", args, "/workspace");
	expect((await deny(scope)).status).toBe(201);
	const agentId = "agent-tome";
	const chat = await server.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("bash", args, { id: "version" })], { stopReason: "toolUse" }),
		fauxAssistantMessage("Done."),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Check the version." });
	await expect.poll(() => server.runtime.isChannelRunning(chat.id)).toBe(false);
	expect(await server.db.listAuditEvents({ agentId })).toContainEqual(
		expect.objectContaining({
			toolName: "bash",
			outcome: "refused",
			decision: expect.stringContaining("standing rule"),
		}),
	);
});

it("never turns an explicit blank scope into a wildcard grant", async () => {
	const { api, server } = await startServer();
	const allow = (toolName: string, scopePattern?: string) =>
		api("/api/approval-rules", {
			method: "POST",
			body: JSON.stringify({ toolName, scopePattern, decision: "allow" }),
		});
	expect((await allow("write", "   ")).status).toBe(400);
	expect(await server.db.approvals.listRules()).toEqual([]);
	expect((await allow("write")).data).toMatchObject({ scopePattern: "*" });
	expect((await allow("write", "git")).data).toMatchObject({ scopePattern: "git" });
	expect((await allow("bash", "git*")).data).toMatchObject({ scopePattern: "git*" });
});
