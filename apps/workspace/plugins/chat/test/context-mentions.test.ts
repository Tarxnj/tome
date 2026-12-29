import { expect, it } from "vitest";
import { fauxAssistantMessage } from "@tome/ai";
import { conversationId, UserEntry } from "@tome/agent";
import { useChatHost } from "../../../test/support/chat-host.js";
const { start } = useChatHost();
const history = (id: string) => ({ kind: "Chat", name: "Journal", start: 6, id });
const content = "Read: Journal (chat)";

async function setup() {
	const { live, faux, call } = await start({
		phone: { origin: "https://owner.example.test", port: 0, sharing: true },
	});
	const { runtime, db } = live;
	const agentId = "agent-tome";
	const earlier = await runtime.createChannel({ agentId });
	await db.updateChannel(earlier.id, { summary: "Journal" });
	const active = await runtime.createChannel({ agentId });
	const send = (mentions: unknown, requestId?: string) =>
		call(`/api/channels/${active.id}/messages`, {
			method: "POST",
			body: JSON.stringify({ content, mentions, requestId }),
		});
	return { runtime, db, earlier, active, send, faux, call, agentId };
}

it("binds a private excerpt to the selected chat and keeps nested IDs in the submission receipt", async () => {
	const { runtime, earlier, active, send, faux } = await setup();
	await runtime.store.appendEntries(
		conversationId(earlier.runtimeConversationId),
		Array.from({ length: 9 }, (_, i) => ({
			kind: UserEntry.kind,
			timestamp: i + 1,
			data: { displayText: `record ${i} ${"🌐".repeat(1700)}` },
		})),
	);
	let seen = "";
	faux.setResponses([
		(ctx) => {
			seen = JSON.stringify(ctx.messages.at(-1));
			return fauxAssistantMessage("Reviewed.");
		},
	]);
	const selected = [history(earlier.id)];
	expect((await send(selected, "receipt")).ok).toBe(true);
	await expect.poll(() => runtime.isChannelRunning(active.id)).toBe(false);
	expect(seen).toContain("record 8");
	expect(seen).not.toContain("record 2");
	expect(seen).not.toContain("\\ud83c");
	expect(seen.length).toBeLessThan(15000);
	const messages = (await runtime.getChannelDetail(active.id))?.messages;
	expect(messages?.[0]).toMatchObject({ content, mentions: selected });
	expect((await send(selected, "receipt")).ok).toBe(true);
	expect((await send([history(active.id)], "receipt")).status).toBe(409);
});

it("rejects altered ranges, renamed or shared subjects, cross-profile and cross-project sources before admission", async () => {
	const { runtime, earlier, active, send, db, call } = await setup();
	const selected = history(earlier.id);
	expect((await send([{ ...selected, start: 4 }])).status).toBe(400);
	expect((await send([selected, selected])).status).toBe(400);
	await db.updateChannel(earlier.id, { summary: "Renamed" });
	const renamed = await send([selected]);
	expect(renamed.status).toBe(409);
	expect(await renamed.text()).toContain("Journal");
	await db.updateChannel(earlier.id, { summary: "Journal" });
	for (const agent of [
		await db.createProfile({ name: "Colleague" }),
		await db.createProject({ name: "Billing", projectMachine: "" }),
	]) {
		const hidden = await runtime.createChannel({ agentId: agent.id });
		await db.updateChannel(hidden.id, { summary: "Journal" });
		expect((await send([history(hidden.id)])).status).toBe(403);
	}
	for (const source of [earlier, active]) {
		expect(
			(
				await call(`/api/channels/${source.id}/sharing`, {
					method: "POST",
					body: JSON.stringify({ role: "viewer", name: "Viewer" }),
				})
			).ok,
		).toBe(true);
		expect((await send([selected])).status).toBe(403);
	}
	expect((await runtime.getChannelDetail(active.id))?.messages).toHaveLength(0);
});

it("checks workspace identity and current tool grants even when two channels have the same name", async () => {
	const { db, agentId, earlier, send } = await setup();
	const profile = await db.getAgent(agentId);
	if (!profile) throw new Error("Missing test profile");
	await db.updateAgent(agentId, { enabledTools: profile.enabledTools.filter((tool) => tool !== "search_history") });
	expect((await send([history(earlier.id)])).status).toBe(403);
});
it("describes a selected profile and project without exposing their private instructions or filesystem", async () => {
	const { db, call, faux, active, runtime } = await setup();
	const project = await db.createProject({ name: "Website", projectMachine: "" });
	await db.updateAgent(project.id, { roleDescription: "Landing pages", instructions: "Confidential brief." });
	const profile = await db.getAgent(active.profileId);
	if (!profile) throw new Error("Test requires the active profile.");
	const prefix = `${profile.name} (profile) and `;
	let sent = "";
	faux.setResponses([
		(ctx) => {
			sent = JSON.stringify(ctx.messages.at(-1));
			return fauxAssistantMessage("Reviewed.");
		},
	]);
	const result = await call(`/api/channels/${active.id}/messages`, {
		method: "POST",
		body: JSON.stringify({
			content: `${prefix}Website (project)`,
			mentions: [
				{ id: active.profileId, name: profile.name, start: 0, kind: "Profile" },
				{ id: project.id, name: "Website", start: prefix.length, kind: "Project" },
			],
		}),
	});
	expect(result.ok).toBe(true);
	await expect.poll(() => runtime.isChannelRunning(active.id)).toBe(false);
	expect(sent).toContain("Landing pages");
	expect(sent).not.toContain("Confidential brief.");
	expect(sent).not.toContain(project.workspaceDir);
});

it("rejects a stale label even when a newer reference selects the same chat", async () => {
	const { runtime, earlier, active, call, db } = await setup();
	await db.updateChannel(earlier.id, { summary: "Ledger" });
	const prefix = `${content} and `;
	const previous = history(earlier.id);
	const response = await call(`/api/channels/${active.id}/messages`, {
		method: "POST",
		body: JSON.stringify({
			content: `${prefix}Ledger (chat)`,
			mentions: [previous, { ...previous, name: "Ledger", start: prefix.length }],
		}),
	});
	expect(response.status).toBe(409);
	expect(await response.text()).toContain(previous.name);
	expect((await runtime.getChannelDetail(active.id))?.messages).toEqual([]);
});

it("accepts a completed helper only in its parent and keeps a different profile’s unattached project private", async () => {
	const { active, earlier, runtime, db, call, faux, agentId } = await setup();
	const child = await runtime.createChannel({ agentId, startedBy: "subagent", parentChannelId: active.id });
	const helper = await db.createSubagent({
		parentChannelId: active.id,
		childChannelId: child.id,
		parentAgentId: agentId,
		targetAgentId: agentId,
		kind: "subagent",
		role: "Reader",
		readOnly: true,
		task: "Count the pages.",
	});
	await db.updateSubagent(helper.id, { status: "completed", summary: "Twelve pages." });
	const send = (channel: string, kind: string, id: string, name: string) =>
		call(`/api/channels/${channel}/messages`, {
			method: "POST",
			body: JSON.stringify({ content: `${name} (${kind.toLowerCase()})`, mentions: [{ kind, id, name, start: 0 }] }),
		});
	const other = await db.createProfile({ name: "Colleague" });
	const otherProject = await db.createProject({ name: "Reports", ownerProfileId: other.id });
	expect((await send(active.id, "Project", otherProject.id, "Reports")).status).toBe(403);
	expect((await send(earlier.id, "Subagent", helper.id, "Reader")).status).toBe(403);
	expect((await send(active.id, "Subagent", helper.id, "Previous title")).status).toBe(409);
	let sent = "";
	faux.setResponses([
		(ctx) => {
			sent = JSON.stringify(ctx.messages.at(-1));
			return fauxAssistantMessage("Reviewed.");
		},
	]);
	expect((await send(active.id, "Subagent", helper.id, "Reader")).ok).toBe(true);
	await expect.poll(() => runtime.isChannelRunning(active.id)).toBe(false);
	expect(sent).toContain("Count the pages.");
	expect(sent).toContain("Twelve pages.");
	expect(sent).not.toContain(child.id);
});
