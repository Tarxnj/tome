import { expect, it, onTestFinished, vi } from "vitest";
import { fauxAssistantMessage } from "@tome/ai";
import { AssistantEntry, conversationId, UserEntry } from "@tome/agent";
import { isRecord } from "@tome/kit/json";
import type { MachineNetwork } from "@tome/tunnel";
import { createTestHost } from "../../../src/extensions/testing.js";
import { EventHub } from "../../../src/http/websocket-events.js";
import { messageText } from "../../chat/server/transcript.js";
import { openChatSync } from "../server/chat-sync.js";
import { machineRequest, ownerRequest } from "../server/owner-network.js";

async function linkedChats() {
	const a = await createTestHost(),
		b = await createTestHost();
	onTestFinished(async () => {
		await Promise.all([a.dispose(), b.dispose()]);
	});
	const source = a.host,
		copy = b.host;
	const accessId = "A".repeat(43),
		reverse = "B".repeat(43);
	const directory = (machine: string, id: string): MachineNetwork => ({
		list: async () => [{ id: machine, accessId: id, online: true }],
		caller: () => undefined,
		authorizes: () => false,
		call: async () => {
			throw new Error("Unreachable");
		},
	});
	const outbound = directory("mini", accessId),
		inbound = directory("desk", reverse);
	const desk = await openChatSync(source.db, source.runtime, () => outbound, new EventHub());
	const mini = await openChatSync(copy.db, copy.runtime, () => inbound, new EventHub());
	onTestFinished(async () => {
		await Promise.all([desk.close(), mini.close()]);
	});
	const empty = { kind: "empty", requestId: crypto.randomUUID(), title: "Empty chat" } as const;
	const created = await mini.manage("desk", reverse, empty);
	expect(await mini.manage("desk", reverse, empty)).toEqual(created);
	await expect(mini.manage("desk", reverse, { ...empty, title: "Different request" })).rejects.toMatchObject({
		status: 409,
	});
	const project = await source.db.createProject({ name: "Test project" });
	const chat = await source.runtime.createChannel({ agentId: project.id });
	const local = created.id && (await copy.db.getChannel(created.id));
	if (!local) throw Error("Missing empty chat");
	const grant = { chats: "all", run: false, imports: false, reply: true };
	const access = { action: "access", machine: "mini", accessId };
	const edit = (revision: number, grants: object) =>
		ownerRequest(source.db, source.runtime, outbound, { ...access, revision, grants });
	const other = (revision: number, reply: boolean) =>
		ownerRequest(copy.db, copy.runtime, inbound, {
			action: "access",
			machine: "desk",
			accessId: reverse,
			revision,
			grants: { ...grant, reply },
		});
	const offer = { kind: "offer", id: chat.id } as const;
	await edit(0, { ...grant, projects: { [project.id]: "block" } });
	await expect(desk.manage("mini", accessId, offer)).rejects.toMatchObject({ status: 403 });
	await edit(1, grant);
	await other(0, true);
	return { source, copy, chat, local, desk, mini, inbound, accessId, reverse, edit, other, grant, project, offer };
}

it("checks grants after the round trip and retries a lost receipt without resending committed text", async () => {
	const { source, copy, chat, local, desk, mini, inbound, accessId, reverse, edit, other, grant, project, offer } =
		await linkedChats();
	const first = await desk.manage("mini", accessId, offer);
	if (!first.id) throw Error("Missing offer");
	const append = (host: typeof source, id: number, text: string) =>
		host.runtime.store.appendEntries(conversationId(id), [{ kind: UserEntry.kind, data: { displayText: text } }]);
	await append(source, chat.runtimeConversationId, "shared only once");
	const sent: string[] = [];
	let drop = false,
		revoke = false,
		apply: unknown;
	const receive = (body: unknown, who = accessId) =>
		machineRequest(source.db, source.runtime, source.auth, who, body, undefined, desk);
	inbound.call = async (target, body, expected) => {
		expect([target, expected]).toEqual(["desk", reverse]);
		const result = await receive(body);
		sent.push(JSON.stringify([body, result]));
		if (isRecord(body) && body.kind === "apply") {
			apply = body;
			if (drop) throw Error("lost acknowledgement");
		}
		if (revoke) await other(1, false);
		return result;
	};
	const link = { kind: "link", id: local.id, remote: chat.id, offer: first.id } as const;
	const { id: linked } = await mini.manage("desk", reverse, link);
	if (!linked) throw Error("Missing local link");
	expect(sent.join("")).toContain("shared only once");
	const sync = () => mini.manage("desk", reverse, { kind: "sync", id: linked });
	const text = async (host: typeof source, id: string) =>
		(await host.runtime.getChannelDetail(id))?.messages.map((m) => m.content);
	sent.length = 0;
	await append(copy, local.runtimeConversationId, "second");
	drop = true;
	await expect(sync()).rejects.toThrow("lost acknowledgement");
	expect(sent.join("")).not.toContain("shared only once");
	expect(sent.join("")).toContain("second");
	drop = false;
	sent.length = 0;
	await sync();
	expect(sent.join("")).not.toMatch(/shared only once|second/);
	if (!isRecord(apply)) throw Error("Missing changes");
	await expect(receive(apply, "C".repeat(43))).rejects.toThrow();
	await expect(receive({ ...apply, source: "wrong-chat" })).rejects.toMatchObject({ status: 403 });
	const { changes, ...route } = apply;
	if (!isRecord(changes) || !Array.isArray(changes.commits)) throw Error("Missing commit");
	const copies = changes.commits.map((edit) => ({ ...edit, id: crypto.randomUUID(), writer: first.id }));
	await expect(receive({ ...apply, changes: { ...changes, commits: copies } })).rejects.toMatchObject({
		status: 403,
	});
	const late = await receive({
		...route,
		kind: "fetch",
		inventory: { version: 1, session: changes.session, ids: [] },
	});
	expect(JSON.stringify(late)).not.toContain("second");
	await receive(apply);
	expect(await text(source, chat.id)).toEqual(["shared only once", "second"]);
	await append(source, chat.runtimeConversationId, "later");
	revoke = true;
	await expect(sync()).rejects.toMatchObject({ status: 403 });
	expect(await text(copy, local.id)).toEqual(["shared only once", "second"]);
	revoke = false;
	await other(2, true);
	await sync();
	expect(await text(copy, local.id)).toEqual(["shared only once", "second", "later"]);
	await edit(2, { ...grant, projects: { [project.id]: "block" } });
	await expect(receive(apply)).rejects.toMatchObject({ status: 403 });

	const { session } = changes;
	if (typeof session !== "string") throw Error("Missing session");
	const revisions = (host: typeof source) =>
		host.db.sqlite.get("SELECT 1 FROM tome_session_history WHERE session=? LIMIT 1", session);
	expect(await revisions(source)).toBeDefined();
	expect(await revisions(copy)).toBeDefined();
	await mini.manage("desk", reverse, { kind: "stop", id: linked });
	expect(await revisions(copy)).toBeUndefined();
	expect(await text(copy, local.id)).toEqual(["shared only once", "second", "later"]);
	expect(await revisions(source)).toBeDefined();
	await source.db.deleteChannel(chat.id);
	expect(await revisions(source)).toBeUndefined();
});

it.each([
	["📘", 1],
	["e\u0301", 1],
	["👩‍💻", 2],
] as const)("keeps the full synced turn when the model excerpt would split %s", async (character, overlap) => {
	const { source, copy, chat, local, desk, mini, inbound, accessId, reverse, offer } = await linkedChats();
	const { id } = await desk.manage("mini", accessId, offer);
	if (!id) throw new Error("Missing offer");
	const tail = "z".repeat(64_000 - overlap);
	const text = `Start ${character}${tail}`;
	await source.runtime.store.appendEntries(conversationId(chat.runtimeConversationId), [
		{ kind: UserEntry.kind, data: { displayText: text } },
	]);
	inbound.call = (_, body) => machineRequest(source.db, source.runtime, source.auth, accessId, body, undefined, desk);
	await mini.manage("desk", reverse, { kind: "link", id: local.id, remote: chat.id, offer: id });
	expect((await copy.runtime.getChannelDetail(local.id))?.messages[0]?.content).toBe(text);
	const page = await copy.runtime.store.scanEntries(
		{ conversationId: conversationId(local.runtimeConversationId) },
		10,
	);
	const prompt = messageText(page.items.find((entry) => entry.kind === "workspace.user")?.model?.[0]);
	expect(prompt.isWellFormed()).toBe(true);
	expect(prompt.endsWith(`[Earlier messages omitted]\n${tail}`)).toBe(true);
});

it("shares only completed dialogue, resumes after contention and rejects a stale choice", async () => {
	const { source, copy, chat, local, desk, mini, inbound, accessId, reverse, offer } = await linkedChats();
	const { id: ticket } = await desk.manage("mini", accessId, offer);
	if (!ticket) throw new Error("Missing ticket");
	expect(await desk.manage("mini", accessId, offer)).toEqual({ id: ticket });
	const id = conversationId(chat.runtimeConversationId);
	const createdAt = "2025-02-05T00:00:00.000Z";
	await source.runtime.store.appendEntries(id, [
		{ kind: "workspace.user", data: { turns: [{ role: "user", content: "Original message", createdAt }] } },
		{ kind: "workspace.internal", data: { text: "Internal note" } },
		{ kind: AssistantEntry.kind, model: [fauxAssistantMessage("Interrupted reply", { stopReason: "aborted" })] },
		{ kind: AssistantEntry.kind, model: [fauxAssistantMessage("Complete reply")] },
	]);
	const frames: string[] = [];
	inbound.call = async (_, body) => {
		const result = await machineRequest(source.db, source.runtime, source.auth, accessId, body, undefined, desk);
		frames.push(JSON.stringify(result));
		return result;
	};
	const link = { kind: "link", id: local.id, remote: chat.id, offer: ticket } as const;
	const { id: linked } = await mini.manage("desk", reverse, link);
	if (!linked) throw new Error("Missing link");
	expect(frames.join("")).not.toMatch(/Internal note|Interrupted reply/);
	const turns = async () => (await copy.runtime.getChannelDetail(local.id))?.messages.map((t) => t.content);
	expect(await turns()).toEqual(["Original message", "Complete reply"]);
	expect(await mini.manage("desk", reverse, link)).toEqual({ id: linked });
	await expect(mini.manage("desk", reverse, { ...link, offer: crypto.randomUUID() })).rejects.toMatchObject({
		status: 409,
	});
	const sync = () => mini.manage("desk", reverse, { kind: "sync", id: linked });
	const submitting = vi.spyOn(source.runtime, "isSubmitting").mockReturnValueOnce(true);
	await expect(sync()).rejects.toThrow(/Wait for the chat/);
	submitting.mockRestore();
	expect(await mini.list()).toMatchObject([{ paused: true }]);
	await sync();
	expect(await mini.list()).toMatchObject([{ paused: false }]);
	await source.runtime.store.appendEntries(id, [{ kind: UserEntry.kind, data: { displayText: "At the office" } }]);
	await copy.runtime.store.appendEntries(conversationId(local.runtimeConversationId), [
		{ kind: UserEntry.kind, data: { displayText: "At home" } },
	]);
	await sync();
	const inspect = async () =>
		(await mini.manage("desk", reverse, { kind: "inspect", id: linked })).versions?.filter((v) => v.current);
	const heads = await inspect();
	expect(heads).toHaveLength(2);
	const expected = heads?.map((v) => v.id) ?? [];
	const keep = heads?.find((v) => v.local)?.id;
	if (!keep) throw new Error("Missing local revision");
	await source.runtime.store.appendEntries(id, [{ kind: UserEntry.kind, data: { displayText: "Another message" } }]);
	await expect(mini.manage("desk", reverse, { kind: "choose", id: linked, keep, expected })).rejects.toMatchObject({
		status: 409,
	});
	expect((await turns())?.at(-1)).toBe("At home");
	await sync();
	expect(await inspect()).toHaveLength(2);
	expect(await inspect()).not.toEqual(heads);
});

it("warns once without exposing storage details when the initial link refresh fails", async () => {
	const a = await createTestHost();
	onTestFinished(() => a.dispose());
	const { db, runtime } = a.host;
	const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const read = vi.spyOn(db.sqlite, "all").mockRejectedValueOnce(new Error("private path"));
	onTestFinished(() => {
		read.mockRestore();
		warn.mockRestore();
	});
	const sync = await openChatSync(db, runtime, () => undefined, new EventHub());
	onTestFinished(() => sync.close());
	await expect.poll(() => warn.mock.calls).toContainEqual(["Could not refresh linked chats."]);
	expect(await sync.list()).toEqual([]);
});
