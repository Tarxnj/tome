import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { expect, it } from "vitest";
import { scriptCall, startServer, waitFor } from "../../../test/host/fixtures/test-server.js";
import { useChatHost } from "../../../test/support/chat-host.js";

const { start, stop } = useChatHost();
const agentId = "agent-tome";
const toolName = "a2a_call_agent";
const name = "Studio Team";
const send = (peer: string, id: string) =>
	fauxAssistantMessage([fauxToolCall(toolName, { peer, task: "Count drafts" }, { id })]);

async function pair(enabledTools = [toolName]) {
	const { live, faux } = await start();
	const receiver = await startServer();
	receiver.faux.setResponses(["One.", "Two.", "Three."].map((text) => fauxAssistantMessage(text)));
	await live.db.updateAgent(agentId, { enabledTools });
	const connect = (label = name) =>
		live.a2a.addPeer({ name: label, url: receiver.server.url, authToken: receiver.server.token });
	return { live, faux, connect, received: () => receiver.server.runtime.listChannels() };
}

it("does not send a pending task to a replacement peer after restarting the host", async () => {
	const { live, faux } = await start();
	const receiver = await startServer();
	receiver.faux.setResponses([fauxAssistantMessage("Replacement answered")]);
	await live.db.updateAgent(agentId, { enabledTools: [toolName] });
	const original = await live.a2a.addPeer({ name, url: live.url });
	const chat = await live.runtime.createChannel({ agentId });
	faux.setResponses([send(name, "review")]);
	await live.runtime.sendMessage(chat.id, { content: "Ask Studio." });
	const pending = await waitFor(async () => (await live.db.approvals.list({ status: "pending" }))[0]);
	await stop();
	const reopened = await start();
	await reopened.live.a2a.removePeer(original.id);
	const replacement = await reopened.live.a2a.addPeer({
		name,
		url: receiver.server.url,
		authToken: receiver.server.token,
	});
	expect(replacement.status).toBe("connected");
	reopened.faux.setResponses([fauxAssistantMessage("Finished.")]);
	await reopened.live.runtime.decideApproval(pending.id, "allow_once");
	await expect.poll(() => reopened.live.runtime.isChannelRunning(chat.id)).toBe(false);
	expect(await receiver.server.runtime.listChannels()).toEqual([]);
	const detail = await reopened.live.runtime.getChannelDetail(chat.id);
	expect(detail?.messages.flatMap((m) => m.toolCalls ?? [])).toMatchObject([{ id: "review", isError: true }]);
	expect(pending).toMatchObject({
		scope: original.id,
		args: { peer: original.id },
		reason: expect.stringContaining(name),
	});
});

it.each(["allow_always", "allow_conversation"] as const)(
	"keeps %s for the approved peer when a slug is reused",
	async (decision) => {
		const { live, faux, connect, received } = await pair([toolName, "codemode"]);
		const first = await connect();
		const chat = await live.runtime.createChannel({ agentId });
		const ask = async (id: string) => {
			faux.setResponses([
				fauxAssistantMessage([scriptCall(toolName, { peer: first.slug, task: "Count drafts" }, id)]),
				fauxAssistantMessage("Finished."),
			]);
			await live.runtime.sendMessage(chat.id, { content: "Ask Studio." });
			return waitFor(
				async () =>
					(await live.db.approvals.list({ status: "pending" }))[0] ??
					((await live.runtime.isChannelRunning(chat.id)) ? undefined : null),
			);
		};
		const pending = await ask("first");
		if (!pending) throw new Error("Missing approval.");
		await live.runtime.decideApproval(pending.id, decision);
		await expect.poll(() => live.runtime.isChannelRunning(chat.id)).toBe(false);
		expect(await ask("again")).toBeNull();
		expect(await received()).toHaveLength(2);
		await live.a2a.removePeer(first.id);
		const second = await connect();
		expect(second.slug).toBe(first.slug);
		const fresh = await ask("replacement");
		expect(await received()).toHaveLength(2);
		expect(fresh).toMatchObject({ scope: second.id, args: { peer: second.id } });
	},
);

it("lists stable peer IDs and sends only the explicit selection when names collide", async () => {
	const { live, faux, connect, received } = await pair(["list_agents", toolName]);
	const first = await connect();
	const second = await connect(name.toUpperCase());
	await expect(live.a2a.callPeer(name, "Count drafts")).rejects.toThrow(/ID/);
	const chat = await live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("list_agents", {}, { id: "directory" })]),
		send(name, "ambiguous"),
		send(second.id, "selected"),
		fauxAssistantMessage("Finished."),
	]);
	await live.runtime.sendMessage(chat.id, { content: "Ask the team." });
	await expect.poll(() => live.runtime.isChannelRunning(chat.id)).toBe(false);
	expect(await received()).toHaveLength(1);
	const calls = (await live.runtime.getChannelDetail(chat.id))?.messages.flatMap((m) => m.toolCalls ?? []);
	expect(calls?.[0]?.result).toContain(first.id);
	expect(calls?.[0]?.result).toContain(second.id);
	expect(calls?.[1]).toMatchObject({ isError: true, result: expect.stringContaining("ID") });
	expect(calls?.[2]?.details).toMatchObject({ peer: second.name });
});

it.each(["studio team", "studio_team"])("keeps a standing refusal for %s when using the ID", async (scopePattern) => {
	const { live, faux, connect, received } = await pair();
	const peer = await connect();
	await live.db.approvals.createRule({ agentId, toolName, scopePattern, decision: "deny" });
	const chat = await live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	faux.setResponses([send(peer.id, "review"), fauxAssistantMessage("Finished.")]);
	await live.runtime.sendMessage(chat.id, { content: "Ask Studio." });
	await expect.poll(() => live.runtime.isChannelRunning(chat.id)).toBe(false);
	expect(await received()).toEqual([]);
	expect(await live.db.listAuditEvents({ agentId })).toContainEqual(
		expect.objectContaining({ toolName, outcome: "refused", decision: expect.stringContaining("standing rule") }),
	);
});

it.each(["remove", "disable", "revoke"])(
	"checks current access at dispatch after %s during policy review",
	async (change) => {
		const { live, faux, connect, received } = await pair();
		const original = await connect();
		await connect(original.id);
		const chat = await live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		live.runtime.reloadExtensions([
			{
				name: "change-access",
				async approvalPolicy({ tool }) {
					if (tool === toolName) {
						if (change === "remove") await live.a2a.removePeer(original.id);
						if (change === "disable") await live.a2a.updatePeer(original.id, { enabled: false });
						if (change === "revoke") await live.db.updateAgent(agentId, { enabledTools: [] });
					}
					return undefined;
				},
			},
		]);
		faux.setResponses([send(original.id, "review"), fauxAssistantMessage("Finished.")]);
		await live.runtime.sendMessage(chat.id, { content: "Ask Studio." });
		await expect.poll(() => live.runtime.isChannelRunning(chat.id)).toBe(false);
		expect(await received()).toEqual([]);
		const calls = (await live.runtime.getChannelDetail(chat.id))?.messages.flatMap((m) => m.toolCalls ?? []);
		expect(calls?.[0]).toMatchObject({ id: "review", isError: true });
	},
);

it("does not treat a retired peer ID as another peer's display name", async () => {
	const { live, connect, received } = await pair();
	const first = await connect();
	await connect(first.id);
	await live.a2a.removePeer(first.id);
	await expect(live.a2a.callPeer(first.id, "Count drafts")).rejects.toThrow(/ID/);
	expect(await received()).toEqual([]);
});

it.each([
	["studio team", false],
	["studio_team", false],
	["a*", false],
	["a2a-*", true],
	["*", true],
] as const)("uses an explicit peer grant for %s when the caller gives a name", async (scopePattern, granted) => {
	const { live, faux, connect, received } = await pair();
	const peer = await connect();
	await live.db.approvals.createRule({ agentId, toolName, scopePattern, decision: "allow" });
	const chat = await live.runtime.createChannel({ agentId });
	faux.setResponses([send(name, "review"), fauxAssistantMessage("Finished.")]);
	await live.runtime.sendMessage(chat.id, { content: "Ask Studio." });
	const pending = await waitFor(
		async () =>
			(await live.db.approvals.list({ status: "pending" }))[0] ??
			((await live.runtime.isChannelRunning(chat.id)) ? undefined : null),
	);
	expect(await received()).toHaveLength(granted ? 1 : 0);
	if (granted) expect(pending).toBeNull();
	else expect(pending?.scope).toBe(peer.id);
});
