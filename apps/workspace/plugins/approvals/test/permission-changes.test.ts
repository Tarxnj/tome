import { join } from "node:path";
import { existsSync } from "node:fs";
import { conversationId } from "@tome/agent";
import { fauxAssistantMessage, fauxToolCall, getCurrentTools } from "@tome/ai";
import { it, expect, vi } from "vitest";
import { startServer, waitFor } from "../../../test/host/fixtures/test-server.js";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { AgentContextState, type AgentContextValue } from "../../../src/agent-context.js";
import { approvalScope } from "../server/policy.js";

it("keeps a pending action one-time when the administrator locks confirmation during review", async () => {
	const { server, faux, api } = await startServer();
	const chat = await server.runtime.createChannel({ agentId: "agent-tome", approvalMode: "ask_always" });
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("write", { path: "draft.txt", content: "notes" }, { id: "review" })]),
		fauxAssistantMessage("Done."),
	]);
	await server.runtime.sendMessage(chat.id, { content: "Write the draft." });
	const store = server.db.approvals;
	const pending = await waitFor(async () => (await store.list({ status: "pending", channelId: chat.id }))[0]);
	const rules = await store.listRules();
	const policy = vi.spyOn(server.db.policy, "document", "get").mockReturnValue({
		version: 1,
		scopes: { workspace: { locks: { askFirst: true } } },
	});
	const decide = (decision: string) =>
		api(`/api/approvals/${pending.id}/decide`, { method: "POST", body: JSON.stringify({ decision }) });
	try {
		for (const decision of ["allow_always", "allow_conversation"]) {
			expect((await decide(decision)).status).toBe(409);
			expect((await store.get(pending.id))?.status).toBe("pending");
		}
		expect((await decide("allow_once")).status).toBe(200);
		await expect.poll(() => server.runtime.isChannelRunning(chat.id)).toBe(false);
		expect(await store.listRules()).toEqual(rules);
	} finally {
		policy.mockRestore();
	}
});

it("rejects a corrupted stored scope rather than turning an exact path into a prefix grant", async () => {
	const {
		server: { db },
	} = await startServer();
	const grant = await db.approvals.createRule({
		agentId: "agent-tome",
		toolName: "write",
		scopePattern: "report*",
		scopeMatch: "exact",
		decision: "allow",
	});
	await db.sqlite.run("UPDATE tome_app_approval_rules SET scope_match='damaged' WHERE id=?", grant.id);
	await expect(db.approvals.listRules()).rejects.toThrow("Invalid stored approval scope");
	await db.sqlite.run(
		"UPDATE tome_app_approval_rules SET scope_match='exact',decision='invalid' WHERE id=?",
		grant.id,
	);
	await expect(db.approvals.listRules()).rejects.toThrow("Invalid stored approval decision");
});

it("keeps a double-dot filename relative without confusing it with a parent directory", () => {
	const root = join(process.cwd(), "sample");
	expect(approvalScope("write", { path: join(root, "..plan") }, root)).toBe("..plan");
	const sibling = join(root, "..", "sibling");
	expect(approvalScope("write", { path: sibling }, root)).toBe(sibling);
	expect(approvalScope("write", { path: "draft" }, root)).toBe("draft");
});

it.each([{ startedBy: "subagent" }, { depth: 1 }, { readOnly: true }] as const)(
	"blocks device inspection when the advertised owner session changes to %o",
	async (change) => {
		const { server, faux, api } = await startServer();
		const { runtime, db } = server;
		const agentId = "agent-tome";
		const chat = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		const grant = await api(`/api/channels/${chat.id}/device-work`, {
			method: "POST",
			body: JSON.stringify({ action: "grant" }),
		});
		expect(grant.data).toMatchObject({ granted: true });
		faux.setResponses([
			async ({ messages }) => {
				expect(getCurrentTools(messages).map((tool) => tool.name)).toContain("inspect_tome");
				await runtime.store.updateState<AgentContextValue>(
					conversationId(chat.runtimeConversationId),
					AgentContextState.namespace,
					(current) => ({ ...expectPresent(current), ...change }),
					{ forkPolicy: AgentContextState.forkPolicy },
				);
				return fauxAssistantMessage([fauxToolCall("inspect_tome", {}, { id: "inspect" })]);
			},
			fauxAssistantMessage("Stopped."),
		]);
		await runtime.sendMessage(chat.id, { content: "Check this installation." });
		await expect.poll(() => runtime.isChannelRunning(chat.id)).toBe(false);
		const calls = (await runtime.getChannelDetail(chat.id))?.messages.flatMap((m) => m.toolCalls ?? []);
		expect(calls).toMatchObject([{ id: "inspect", isError: true, result: expect.stringContaining("direct owner") }]);
		expect(await db.approvals.list({ channelId: chat.id })).toEqual([]);
	},
);

it.each(["restricted", "readonly", "background"] as const)(
	"uses current permissions for a %s assignment after a tool was advertised",
	async (change) => {
		const {
			server: { runtime, db },
			faux,
		} = await startServer();
		const agentId = "agent-tome";
		const profile = expectPresent(await db.getAgent(agentId));
		await db.updateAgent(agentId, { enabledTools: ["write", "search_history"] });
		const chat = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		const id = conversationId(chat.runtimeConversationId);
		const draft = "late.txt";
		const request =
			change === "background"
				? fauxToolCall("search_history", { query: "private" }, { id: "late" })
				: fauxToolCall("write", { path: draft, content: "late" }, { id: "late" });
		faux.setResponses([
			async () => {
				await runtime.store.putState(
					id,
					AgentContextState.namespace,
					{
						agentId,
						channelId: chat.id,
						startedBy: change === "background" ? "subagent" : "user",
						depth: 0,
						readOnly: change === "readonly",
						...(change === "restricted" && { allowedTools: ["read"] }),
					},
					{ forkPolicy: "initial" },
				);
				return fauxAssistantMessage([request], { stopReason: "toolUse" });
			},
			fauxAssistantMessage("Checked."),
		]);
		await runtime.sendMessage(chat.id, { content: "Check the assignment." });
		await expect.poll(() => runtime.isChannelRunning(chat.id)).toBe(false);
		const result = expectPresent(await runtime.getChannelDetail(chat.id))
			.messages.flatMap((m) => m.toolCalls ?? [])
			.find((c) => c.id === "late");
		expect(result?.result).toContain(
			change === "background"
				? "private owner session"
				: change === "readonly"
					? "read-only mode"
					: "outside the assignment",
		);
		expect(result?.isError).toBe(true);
		expect(existsSync(join(profile.workspaceDir, draft))).toBe(false);
	},
);
