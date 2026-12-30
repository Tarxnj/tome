import { conversationId } from "@tome/agent";
import { AgentContextState } from "../../../src/agent-context.js";
import { randomUUID } from "node:crypto";
import { fauxAssistantMessage, fauxToolCall, getCurrentTools } from "@tome/ai";
import { expect, it, vi } from "vitest";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { useChatHost } from "../../../test/support/chat-host.js";
import { toolTurn } from "../../../test/support/tool-turn.js";

const { start, stop } = useChatHost();
const agentId = "agent-tome";
const origin = "https://review.example.test";
const config = { devMode: true, phone: { port: 0, origin, sharing: true }, disabledExtensions: ["codemode"] as const };
const send = (value: object) => ({
	method: "POST",
	// Large JSON fixtures can block the in-process client past the server's idle socket timeout.
	headers: { "content-type": "application/json", connection: "close" },
	body: JSON.stringify(value),
});
const add = (from: number, insert: string, to = from) => [{ from, to, insert }];
async function json(response: Response) {
	const body = await response.json();
	expect(response.ok, body.error).toBe(true);
	return body;
}

async function open() {
	let host = await start(config);
	const chat = await host.live.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const root = `/api/channels/${chat.id}`;
	const notes = (change?: object) => host.call(`${root}/notes`, change ? send(change) : undefined);
	const owner = (packet: object, doc = document) => host.call(`${root}/notes?document=${doc}`, send(packet));
	const { id, document } = await json(await notes({ action: "new-document", title: "Field guide" }));
	async function invite(name: string, role = "collaborator") {
		const { url } = await json(await host.call(`${root}/sharing`, send({ name, role })));
		const invite = new URL(url);
		const path = () => `http://127.0.0.1:${host.live.phonePort}/api${invite.pathname}`;
		const joined = await fetch(`${path()}/join`, { ...send({ token: invite.hash.slice(1) }), headers: { origin } });
		const cookie = expectPresent(expectPresent(joined.headers.get("set-cookie")).split(";")[0]);
		return {
			member: invite.pathname.split("/").pop(),
			post: (packet: object, manage = false) =>
				fetch(`${path()}/notes${manage ? "" : `?document=${document}`}`, {
					...send(packet),
					headers: { origin, cookie },
				}),
		};
	}
	async function restart() {
		await stop();
		host = await start(config);
		return host;
	}
	return { host, id, chat, notes, owner, document, invite, restart };
}

it("merges two authors, acknowledges a lost response after restart and never sends old text to a new session", async () => {
	const { id, document, notes, owner, invite, restart } = await open();
	const editor = await invite("Sky");
	const tab = randomUUID();
	expect((await editor.post({ tab })).status).toBe(404);
	await json(await notes({ action: "access", id, revision: 1, access: "edit" }));
	const desk = randomUUID();
	const a = await json(await owner({ tab: desk }));
	const b = await json(await editor.post({ tab }));
	expect(a).toMatchObject({ text: "", version: 0, agent: "none", access: "edit" });
	expect(b.people).toMatchObject([{ name: "Owner" }]);
	const packet = { tab, version: b.version, token: b.token, updates: [add(0, "🌒 ")] };
	const reply = await Promise.all([
		editor.post(packet),
		owner({ tab: desk, version: 0, token: a.token, updates: [add(0, "First"), add(5, "!")] }),
	]);
	for (const r of reply) await json(r);
	const fresh = await json(await owner({ tab: randomUUID() }));
	expect(fresh.version).toBe(3);
	expect(["🌒 First!", "First!🌒 "]).toContain(fresh.text);
	expect(fresh.people.map((p: { name: string }) => p.name)).toEqual(["Sky"]);
	await restart();
	expect((await json(await owner({ tab: desk }))).people).toEqual([]);
	const retry = await json(await editor.post(packet));
	expect(retry.version).toBe(3);
	expect(retry.updates).toHaveLength(3);
	expect(retry).not.toHaveProperty("text");
	expect((await editor.post({ ...packet, updates: [add(0, "other")] })).status).toBe(409);
	expect((await owner({ tab: randomUUID(), version: 0, token: a.token })).status).toBe(409);
	const again = await json(await owner({ tab: desk }));
	expect(again.text).toBe(fresh.text);
	expect(again.people).toMatchObject([{ name: "Sky" }]);
	const group = (await json(await notes()))[0];
	expect(group).toMatchObject({ id, revision: 2, documents: [{ id: document, title: "Field guide", agent: "none" }] });
	expect(JSON.stringify(group)).not.toContain("First!");
});

it("rechecks roles, prevents cross-chat writes, rejects malformed edits and deletes the whole revision log", async () => {
	const { host, id, document, notes, owner, invite } = await open();
	const viewer = await invite("Lee", "viewer");
	const guest = await invite("Sky");
	const tab = randomUUID();
	await json(await notes({ action: "access", id, revision: 1, access: "edit" }));
	const frame = await json(await viewer.post({ tab }));
	expect(frame.access).toBe("read");
	const edit = { tab, version: 0, token: frame.token, updates: [add(0, "write")] };
	expect((await viewer.post(edit)).status).toBe(403);
	expect((await guest.post({ action: "new-document", title: "Surprise" }, true)).status).toBe(403);
	const other = await host.live.runtime.createChannel({ agentId });
	expect((await host.call(`/api/channels/${other.id}/notes?document=${document}`, send({ tab }))).status).toBe(404);
	const session = await json(await guest.post({ tab }));
	for (const updates of [[add(1, "oops")], [add(0, "\ud800")], [add(0, "a"), add(3, "bad")]]) {
		expect((await guest.post({ ...edit, token: session.token, updates })).status).toBe(400);
	}
	expect((await json(await guest.post({ ...edit, token: session.token }))).version).toBe(1);
	await json(await notes({ action: "access", id, revision: 2, access: "read" }));
	expect((await guest.post({ ...edit, token: session.token })).status).toBe(403);
	await json(await notes({ action: "grant", id, revision: 3, member: guest.member, access: "blocked" }));
	expect((await guest.post({ tab })).status).toBe(404);
	const remove = { action: "remove-document", id, revision: 4, document };
	expect((await notes({ ...remove, version: 0 })).status).toBe(409);
	await json(await notes({ ...remove, version: 1 }));
	expect((await owner({ tab })).status).toBe(404);
	expect(await host.live.db.sqlite.all("SELECT * FROM tome_app_document_updates")).toEqual([]);
});

it("pages a long document without truncating emoji or mixing versions in the model context", async () => {
	const { host, chat, notes, id, document, owner } = await open();
	await json(await notes({ action: "document-access", agent: "read", id, document, revision: 1 }));
	const tab = randomUUID();
	const initial = await json(await owner({ tab }));
	const body = `${"a".repeat(5999)}🛶 at dawn`;
	const written = await json(await owner({ tab, version: 0, token: initial.token, updates: [add(0, body)] }));
	const read = (args: Parameters<typeof toolTurn>[3]) =>
		toolTurn(host, chat.id, "read_document", { id: document, ...args });
	const page = JSON.parse((await read({})).text);
	expect(page.text).toBe("a".repeat(5999));
	const next = { start: page.nextStart, version: page.version };
	expect(JSON.parse((await read(next)).text).text).toBe("🛶 at dawn");
	expect((await read({ start: page.nextStart })).isError).toBe(true);
	expect((await read({ start: 6000, version: page.version })).isError).toBe(true);
	await json(await owner({ tab, version: 1, token: written.token, updates: [add(0, "2027")] }));
	expect((await read(next)).isError).toBe(true);
});

it("applies related agent changes in order as one revision or leaves the live document intact", async () => {
	const { host, chat, id, document, notes, owner } = await open();
	await json(await notes({ action: "document-access", id, document, revision: 1, agent: "edit" }));
	const tab = randomUUID();
	const { token } = await json(await owner({ tab }));
	const original = "Day 1\nNotes\nDay 2";
	const before = await json(await owner({ tab, token, version: 0, updates: [add(0, original)] }));
	const change = (additional: { find: string; replace: string }[], version = 1) =>
		toolTurn(host, chat.id, "edit_document", { id: document, version, find: "Day 1", replace: "First", additional });
	expect((await change([{ find: "First", replace: "Day 1" }])).isError).toBe(false);
	expect((await change(Array.from({ length: 100 }, () => ({ find: "", replace: "!" })))).isError).toBe(true);
	expect(await json(await owner({ tab }))).toMatchObject({ text: original, version: 1 });
	for (const find of ["Missing", "Day 1", "t"]) {
		expect((await change([{ find, replace: "New" }])).isError).toBe(true);
		expect(await json(await owner({ tab }))).toMatchObject({ text: original, version: 1 });
	}
	const more = [
		{ find: "First", replace: "Morning 🌄" },
		{ find: "Day 2", replace: "Evening" },
	];
	expect((await change(more, 0)).isError).toBe(true);
	expect((await change(more)).isError).toBe(false);
	const reply = await json(await owner({ tab, version: 1, token: before.token }));
	expect(reply).toMatchObject({
		version: 2,
		updates: [{ changes: [...add(0, "Morning 🌄", 5), ...add(12, "Evening", 17)] }],
	});
	expect((await json(await owner({ tab }))).text).toBe("Morning 🌄\nNotes\nEvening");
	await json(await owner({ tab, version: 1, token: before.token, updates: [add(6, "Live ")] }));
	expect(await json(await owner({ tab }))).toMatchObject({ text: "Morning 🌄\nLive Notes\nEvening", version: 3 });
});

it("applies 100 related replacements as one revision and rolls back if only the last fails", async () => {
	const { host, chat, id, document, notes, owner } = await open();
	await json(await notes({ action: "document-access", id, document, revision: 1, agent: "edit" }));
	const tab = randomUUID();
	const { token } = await json(await owner({ tab }));
	const parts = Array.from({ length: 100 }, (_, i) => `[${i}]`);
	const original = parts.join(" ");
	await json(await owner({ tab, token, version: 0, updates: [add(0, original)] }));
	const run = (last: string) =>
		toolTurn(host, chat.id, "edit_document", {
			id: document,
			version: 1,
			find: "[0]",
			replace: "(0)",
			additional: parts.slice(1).map((part, index) => ({
				find: index === 98 ? last : part,
				replace: `(${index + 1})`,
			})),
		});
	expect((await run("missing")).isError).toBe(true);
	expect(await json(await owner({ tab }))).toMatchObject({ text: original, version: 1 });
	expect((await run("[99]")).isError).toBe(false);
	expect(await json(await owner({ tab }))).toMatchObject({
		text: original.replaceAll("[", "(").replaceAll("]", ")"),
		version: 2,
	});
});

it("gives the current agent access only by explicit grant and preserves unrelated human edits", async () => {
	const { host, chat, id, document, notes, owner } = await open();
	const run = (name: string, args: Parameters<typeof toolTurn>[3]) => toolTurn(host, chat.id, name, args);
	const tab = randomUUID();
	const write = (version: number, token: string, insert: string) =>
		owner({ tab, version, token, updates: [add(0, insert)] }).then(json);
	const initial = await json(await owner({ tab }));
	await write(0, initial.token, "Red cover");
	expect((await run("read_document", {})).text).not.toContain("Field guide");
	expect((await run("read_document", { id: document })).isError).toBe(true);
	const access = (revision: number, agent: string) =>
		notes({ action: "document-access", id, revision, document, agent }).then(json);
	await access(1, "read");
	expect((await run("read_document", {})).text).toContain("Field guide");
	expect(JSON.parse((await run("read_document", { id: document })).text)).toMatchObject({
		text: "Red cover",
		version: 1,
	});
	const edit = { id: document, version: 1, find: "Red", replace: "Green" };
	expect((await run("edit_document", edit)).isError).toBe(true);
	await access(2, "edit");
	const written = await write(1, (await json(await owner({ tab }))).token, "Cover page\n");
	expect((await run("edit_document", edit)).isError).toBe(false);
	const changes = await json(await owner({ tab, version: written.version, token: written.token }));
	expect(changes).toMatchObject({ version: 3, author: "tome", updates: [{ changes: add(11, "Green", 14) }] });
	expect((await json(await owner({ tab }))).text).toBe("Cover page\nGreen cover");
	expect((await run("edit_document", edit)).isError).toBe(true);
	const another = await host.live.runtime.createChannel({ agentId });
	expect((await toolTurn(host, another.id, "read_document", { id: document })).isError).toBe(true);
	await access(3, "none");
	expect((await run("read_document", { id: document })).isError).toBe(true);
});

it.each(["read_document", "create_document"])(
	"rechecks a stale %s tool after its owner context changes",
	async (name) => {
		const { host, chat, document, notes, id } = await open();
		const { runtime } = host.live;
		await json(await notes({ action: "document-access", id, revision: 1, document, agent: "edit" }));
		host.faux.setResponses([
			async () => {
				await runtime.store.putState(
					conversationId(chat.runtimeConversationId),
					AgentContextState.namespace,
					{
						agentId,
						channelId: chat.id,
						startedBy: "subagent",
						depth: 1,
						readOnly: false,
						...(name === "create_document" && {
							assignedDocument: { id: document, channel: chat.id, access: "edit" },
						}),
					},
					{ forkPolicy: "initial" },
				);
				return fauxAssistantMessage([
					fauxToolCall(name, name === "create_document" ? { title: "Should fail", text: "" } : { id: document }, {
						id: "late",
					}),
				]);
			},
			fauxAssistantMessage("Done"),
		]);
		await runtime.sendMessage(chat.id, { content: "Inspect" });
		await expect.poll(() => runtime.isChannelRunning(chat.id)).toBe(false);
		const detail = expectPresent(await runtime.getChannelDetail(chat.id));
		const call = detail.messages.flatMap((m) => m.toolCalls ?? []).find((t) => t.id === "late");
		expect(call?.result).toMatch(/own conversation|only the main agent/i);
		expect(await json(await notes())).toHaveLength(1);
	},
);

it("lets an invited local helper work on just its assigned page and rechecks the grant on each turn", async () => {
	const { host, chat, id, document, notes, owner } = await open();
	await host.live.db.updateSettings({ askFirst: false });
	const access = (revision: number, agent: string) =>
		notes({ action: "document-access", id, revision, document, agent }).then(json);
	const task = {
		name: "reviewer",
		role: "Reviewer",
		task: "Check this page",
		documentId: document,
		tools: ["read_document"],
	};
	await access(1, "edit");
	expect((await toolTurn(host, chat.id, "spawn_subagent", task)).text).toMatch(/document/i);
	await access(2, "helpers-read");
	const assignment = { ...task, tools: ["read_document", "edit_document"] };
	expect((await toolTurn(host, chat.id, "spawn_subagent", assignment)).isError).toBe(true);
	await access(3, "helpers-edit");
	expect((await toolTurn(host, chat.id, "spawn_subagent", { ...task, machine: "another-machine" })).text).toMatch(
		/local subagent/,
	);
	expect((await toolTurn(host, chat.id, "spawn_subagent", { ...task, tools: [] })).text).toContain("read_document");
	const another = await json(
		await notes({ action: "new-document", title: "Private plans", group: { id, revision: 4 } }),
	);
	await json(
		await notes({ action: "document-access", id, revision: 5, document: another.document, agent: "helpers-edit" }),
	);
	const seen: string[] = [];
	const tool = (name: string, args: Parameters<typeof fauxToolCall>[1]) =>
		fauxAssistantMessage([fauxToolCall(name, args, { id: randomUUID() })], { stopReason: "toolUse" });
	const edit = { id: document, version: 0, find: "", replace: "New headline" };
	host.faux.setResponses([
		tool("spawn_subagent", assignment),
		(ctx) => {
			seen.push(
				getCurrentTools(ctx.messages)
					.map((t) => t.name)
					.sort()
					.join(","),
			);
			return tool("read_document", {});
		},
		(ctx) => {
			seen.push(JSON.stringify(ctx.messages.at(-1)));
			return tool("read_document", { id: another.document });
		},
		(ctx) => {
			seen.push(JSON.stringify(ctx.messages.at(-1)));
			return tool("edit_document", edit);
		},
		(ctx) => {
			seen.push(JSON.stringify(ctx.messages.at(-1)));
			return tool("edit_document", { ...edit, version: 1, replace: "Changed after revocation" });
		},
		(ctx) => {
			seen.push(JSON.stringify(ctx.messages.at(-1)));
			return fauxAssistantMessage("Reviewed");
		},
		fauxAssistantMessage("Review finished"),
	]);
	await host.live.runtime.sendMessage(chat.id, { content: "Review the page with a helper" });
	for (const action of ["allow", "revoke"]) {
		const pending = await vi.waitFor(
			async () => expectPresent((await host.live.db.approvals.list({ status: "pending" }))[0]),
			{ timeout: 3500 },
		);
		expect(pending.reason).toMatch(/live document/);
		if (action === "revoke") await access(6, "edit");
		await host.live.runtime.decideApproval(pending.id, "allow_once");
	}
	await expect.poll(() => host.live.runtime.isChannelRunning(chat.id), { timeout: 8000 }).toBe(false);
	expect(seen[0]).toBe("edit_document,read_document");
	expect(seen[1]).toContain("Field guide");
	expect(seen[1]).not.toContain(another.document);
	expect(seen[2]).toMatch(/unavailable/i);
	expect(seen[3]).toContain(document);
	expect(seen[4]).toMatch(/unavailable/i);
	const transfer = await toolTurn(host, chat.id, "message_subagent", {
		action: "configure",
		name: task.name,
		machine: "another-machine",
	});
	expect(transfer.isError).toBe(true);
	expect(transfer.text).toMatch(/remain on this host/);
	expect(await json(await owner({ tab: randomUUID() }))).toMatchObject({
		text: "New headline",
		author: "tome · Reviewer",
		version: 1,
	});
});

it("merges a human edit with two independently approved subagents working from the same text", async () => {
	const { host, chat, id, document, notes, owner } = await open();
	const { db, runtime } = host.live;
	await json(await notes({ action: "document-access", agent: "helpers-edit", id, document, revision: 1 }));
	const tab = randomUUID();
	const initial = await json(await owner({ tab }));
	const draft = await json(
		await owner({ tab, token: initial.token, version: 0, updates: [add(0, "Warm light and dark skies")] }),
	);
	const tasks = [
		["first", "Warm light", "Red light"],
		["second", "dark skies", "clear skies"],
	] as const;
	const respond = (ctx: { messages: readonly unknown[] }) => {
		const text = JSON.stringify(ctx.messages.at(-1));
		for (const [role, find, replace] of tasks)
			if (text.includes(`Request ${role}`))
				return fauxAssistantMessage([
					fauxToolCall("edit_document", { id: document, version: 1, find, replace }, { id: `change-${role}` }),
				]);
		return fauxAssistantMessage("Done");
	};
	host.faux.setResponses([
		fauxAssistantMessage(
			tasks.map(([role]) =>
				fauxToolCall(
					"spawn_subagent",
					{
						role,
						task: `Request ${role}`,
						documentId: document,
						tools: ["read_document", "edit_document"],
						wait: false,
					},
					{ id: role },
				),
			),
		),
		...Array.from({ length: 10 }, () => respond),
	]);
	await runtime.sendMessage(chat.id, { content: "Improve the guide with two helpers" });
	const pending = () => db.approvals.list({ status: "pending" });
	await expect.poll(async () => (await pending()).length, { timeout: 4500 }).toBe(2);
	const decisions = await pending();
	expect(new Set(decisions.map((d) => d.channelId)).size).toBe(2);
	await json(await owner({ tab, token: draft.token, version: 1, updates: [add(0, "# ")] }));
	await Promise.all(decisions.map((d) => runtime.decideApproval(d.id, "allow_once")));
	await expect
		.poll(async () => (await db.listSubagents(chat.id)).filter((r) => r.status === "completed").length, {
			timeout: 4500,
		})
		.toBe(2);
	expect(await json(await owner({ tab }))).toMatchObject({ text: "# Red light and clear skies", version: 4 });
});

it("will not retarget an old agent edit at matching text a person just pasted elsewhere", async () => {
	const { host, chat, id, document, notes, owner } = await open();
	await json(await notes({ action: "document-access", id, document, revision: 1, agent: "edit" }));
	const tab = randomUUID();
	const { token } = await json(await owner({ tab }));
	const content = "Red cover. Blue pages.";
	const a = await json(await owner({ tab, version: 0, token, updates: [add(0, content)] }));
	await json(await owner({ tab, version: 1, token: a.token, updates: [add(0, "Blue", 3), add(12, "Red", 16)] }));
	const edit = { id: document, version: 1, find: "Red", replace: "Green" };
	expect((await toolTurn(host, chat.id, "edit_document", edit)).isError).toBe(true);
	expect((await json(await owner({ tab }))).text).toBe("Blue cover. Red pages.");
	expect((await toolTurn(host, chat.id, "edit_document", { ...edit, version: 3 })).isError).toBe(false);
	expect((await json(await owner({ tab }))).text).toBe("Blue cover. Green pages.");
});

it("expires presence immediately on an audience change and blocks delivery to a different audience", async () => {
	const { id, notes, owner, invite } = await open();
	const first = await invite("Jane");
	const other = await invite("Mira");
	await json(await notes({ action: "access", id, revision: 1, access: "edit" }));
	const desk = randomUUID();
	const old = await json(await owner({ tab: desk }));
	await json(await first.post({ tab: randomUUID() }));
	await json(await notes({ action: "grant", id, revision: 2, member: first.member, access: "blocked" }));
	expect((await other.post({ tab: randomUUID() }).then(json)).people).toEqual([]);
	expect(
		(await owner({ tab: desk, token: old.token, version: old.version, updates: [add(0, "private edit")] })).status,
	).toBe(409);
	expect((await owner({ tab: desk }).then(json)).text).toBe("");
});

it("refreshes a live document when a participant gains or loses editing without losing posting", async () => {
	const { host, chat, id, notes, invite } = await open();
	const guest = await invite("Sam", "viewer");
	await json(await notes({ action: "access", id, revision: 1, access: "edit" }));
	const role = async (role: string) => {
		const request = send({ subject: { kind: "member", id: guest.member }, target: { scope: "conversation" }, role });
		await json(await host.call(`/api/channels/${chat.id}/sharing/management/roles`, { ...request, method: "PUT" }));
	};
	const tab = randomUUID();
	await role("participant");
	const first = await json(await guest.post({ tab }));
	expect(first.access).toBe("read");
	await role("editor");
	expect((await guest.post({ tab, version: 0, token: first.token })).status).toBe(409);
	const editor = await json(await guest.post({ tab }));
	expect(editor.access).toBe("edit");
	const saved = await json(await guest.post({ tab, version: 0, token: editor.token, updates: [add(0, "Draft")] }));
	await role("participant");
	const poll = { tab, version: saved.version, token: saved.token };
	expect((await guest.post(poll)).status).toBe(409);
	expect((await guest.post({ ...poll, updates: [add(5, "!")] })).status).toBe(403);
	expect(await json(await guest.post({ tab }))).toMatchObject({ access: "read", text: "Draft" });
});

it("adds documents to an existing notebook without consuming a revision on failure", async () => {
	const { id, notes, owner } = await open();
	const more = (revision: number) =>
		notes({ action: "new-document", title: `Page ${revision}`, group: { id, revision } });
	await json(await more(1));
	expect((await more(1)).status).toBe(409);
	for (let i = 2; i < 12; i++) await json(await more(i));
	expect((await more(12)).status).toBe(409);
	const [group] = await json(await notes());
	expect(group.revision).toBe(12);
	expect(group.documents).toHaveLength(12);
	await json(await notes({ action: "delete", id, revision: 12 }));
	expect((await owner({ tab: randomUUID() })).status).toBe(404);
});

it("never overwrites a newer revision once an editor has fallen outside the retained window", async () => {
	const { owner, host, document } = await open();
	const tab = randomUUID();
	const first = await json(await owner({ tab }));
	let frame = first;
	const batch = Array.from({ length: 32 }, () => add(0, "A"));
	for (let i = 0; i < 9; i++) {
		frame = await json(await owner({ tab, token: frame.token, version: frame.version, updates: batch }));
	}
	const late = await owner({ tab, version: 0, token: first.token, updates: [add(0, "B")] });
	expect(late.status).toBe(409);
	const rows = await host.live.db.sqlite.get(
		"SELECT count(*) AS stored FROM tome_app_document_updates WHERE document=?",
		document,
	);
	expect(rows).toEqual({ stored: 256 });
	expect(await json(await owner({ tab }))).toMatchObject({ version: 288, text: "A".repeat(288) });
});

it("rejects invalid text and preserves the previous contents and revision even after a valid first update", async () => {
	const { owner } = await open();
	const tab = randomUUID();
	const first = await json(await owner({ tab }));
	const post = (updates: ReturnType<typeof add>[]) => owner({ tab, version: 0, token: first.token, updates });
	expect((await post([add(0, "🌒"), add(1, "A")])).status).toBe(400);
	expect((await post([add(0, "a".repeat(2 * 1024 * 1024)), add(0, "B")])).status).toBe(413);
	expect((await post([add(0, "first"), add(4, "\r")])).status).toBe(400);
	expect(await json(await owner({ tab }))).toMatchObject({ text: "", version: 0, token: first.token });
});

it("rejects a guest batch that cuts through an emoji even after another editor has replaced it", async () => {
	const { id, notes, owner, invite, restart } = await open();
	const guest = await invite("Ada");
	await json(await notes({ action: "access", id, revision: 1, access: "edit" }));
	const desk = randomUUID();
	const tab = randomUUID();
	const { token } = await json(await owner({ tab: desk }));
	const draft = await json(await owner({ tab: desk, version: 0, token, updates: [add(0, "😀ABCDE")] }));
	const opened = await json(await guest.post({ tab }));
	const remove = (to: number) =>
		guest.post({
			tab,
			version: opened.version,
			token: opened.token,
			updates: [
				[
					{ from: 0, to, insert: "" },
					{ from: 4, to: 5, insert: "" },
				],
			],
		});
	expect((await remove(1)).status).toBe(400);
	expect(await json(await owner({ tab: desk }))).toMatchObject({ text: "😀ABCDE", version: 1 });
	const prefix = "2026-12-26 e\u0301 ";
	await json(
		await owner({
			tab: desk,
			token: draft.token,
			version: 1,
			updates: [add(0, prefix), add(prefix.length, "🛶", prefix.length + 2)],
		}),
	);
	await restart();
	expect((await remove(1)).status).toBe(400);
	expect(await json(await owner({ tab: desk }))).toMatchObject({
		text: `${prefix}🛶ABCDE`,
		version: 3,
		author: "Owner",
	});
	await json(await remove(2));
	expect(await json(await owner({ tab: desk }))).toMatchObject({ text: `${prefix}🛶ABDE`, version: 4, author: "Ada" });
});

it("keeps surrogate pairs intact even when the resulting text would be valid", async () => {
	const { owner } = await open();
	const tab = randomUUID();
	const { token } = await json(await owner({ tab }));
	const seed = add(0, "😀🦀e\u0301");
	const write = (changes: ReturnType<typeof add>) => owner({ tab, version: 0, token, updates: [seed, changes] });
	expect((await write(add(1, "", 3))).status).toBe(400);
	expect((await write([...add(0, "", 1), ...add(1, "", 2)])).status).toBe(400);
	expect(await json(await owner({ tab }))).toMatchObject({ text: "", version: 0, token });
	await json(await write([...add(0, "", 2), ...add(5, "", 6)]));
	expect(await json(await owner({ tab }))).toMatchObject({ text: "🦀e", version: 2 });
});

it("syncs a 2 MiB UTF-8 document through restart and concurrent editors with small catch-up packets", async () => {
	const { id, notes, owner, invite, restart } = await open();
	const editor = await invite("Reed");
	await json(await notes({ action: "access", id, revision: 1, access: "edit" }));
	const tab = randomUUID();
	const first = await json(await owner({ tab }));
	const limit = 2 * 1024 * 1024;
	const text = `${"a".repeat(limit - 4)}😀`;
	const seed = { tab, version: 0, token: first.token, updates: [add(0, text)] };
	const saved = await json(await owner(seed));
	expect(saved).toMatchObject({ version: 1 });
	const peerTab = randomUUID();
	const peer = await json(await editor.post({ tab: peerTab }));
	expect(peer.text).toBe(text);
	await restart();
	expect((await json(await owner(seed))).version).toBe(1);
	const changes = await Promise.all([
		owner({ tab, version: 1, token: saved.token, updates: [add(12, "B", 13)] }),
		editor.post({ tab: peerTab, version: 1, token: peer.token, updates: [add(48, "C", 49)] }),
	]);
	for (const response of changes) {
		const frame = await json(response);
		expect(frame).not.toHaveProperty("text");
		expect(Buffer.byteLength(JSON.stringify(frame))).toBeLessThan(5000);
	}
	const latest = await json(await owner({ tab }));
	expect(latest.version).toBe(3);
	expect(latest.text).toBe(`${text.slice(0, 12)}B${text.slice(13, 48)}C${text.slice(49)}`);
	expect(Buffer.byteLength(latest.text)).toBe(limit);
	const idle = await json(await owner({ tab, version: latest.version, token: latest.token }));
	expect(idle.updates).toEqual([]);
	expect(idle).not.toHaveProperty("text");
	expect(Buffer.byteLength(JSON.stringify(idle))).toBeLessThan(3000);
});

it("lets a guest sync 2,097,152 UTF-16 units across restart and keeps the agent write limit in UTF-8", async () => {
	const { host, chat, id, document, notes, owner, invite, restart } = await open();
	const guest = await invite("Sky");
	await json(await notes({ action: "access", id, revision: 1, access: "edit" }));
	await json(await notes({ action: "document-access", id, document, revision: 2, agent: "edit" }));
	const tab = randomUUID();
	const { token } = await json(await guest.post({ tab }));
	const limit = 2 * 1024 * 1024;
	const text = `${"界".repeat(limit - 2)}😀`;
	const request = { tab, version: 0, token, updates: [add(0, text)] };
	const confirmed = await json(await guest.post(request));
	expect(confirmed.version).toBe(1);
	const change = await toolTurn(host, chat.id, "edit_document", {
		id: document,
		version: 1,
		find: "😀",
		replace: "!",
	});
	expect(change.isError).toBe(true);
	expect((await json(await owner({ tab }))).text === text).toBe(true);
	const grow = { tab, version: 1, token: confirmed.token, updates: [add(limit, "x")] };
	expect((await guest.post(grow)).status).toBe(413);
	await restart();
	expect((await json(await guest.post(request))).version).toBe(1);
	const latest = await json(await guest.post({ tab }));
	expect(latest.text === text).toBe(true);
	expect(latest.version).toBe(1);
});

it("enforces the agent byte limit exactly on the resulting text", async () => {
	const { host, chat, id, document, notes, owner } = await open();
	await json(await notes({ action: "document-access", id, document, revision: 1, agent: "edit" }));
	const tab = randomUUID();
	const { token } = await json(await owner({ tab }));
	const text = `${"é".repeat(1024 * 1024 - 1)}x`;
	await json(await owner({ tab, token, version: 0, updates: [add(0, text)] }));
	const edit = (replace: string) =>
		toolTurn(host, chat.id, "edit_document", { id: document, version: 1, find: "x", replace });
	expect((await edit("界")).isError).toBe(true);
	expect((await edit("é")).isError).toBe(false);
	const after = await json(await owner({ tab }));
	expect(Buffer.byteLength(after.text)).toBe(2 * 1024 * 1024);
	expect(after.version).toBe(2);
});

it("accepts JSON-escaped large text without committing oversized batches", async () => {
	const { owner } = await open();
	const tab = randomUUID();
	const first = await json(await owner({ tab }));
	const limit = 2 * 1024 * 1024;
	const post = (updates: ReturnType<typeof add>[]) => owner({ tab, version: 0, token: first.token, updates });
	expect((await post([add(0, `${"a".repeat(limit - 1)}😀`)])).status).toBe(413);
	expect((await post([add(0, "😀".repeat(limit / 2)), add(limit, "x")])).status).toBe(413);
	expect(await json(await owner({ tab }))).toMatchObject({ text: "", version: 0, token: first.token });
	const text = "\u0001".repeat(limit);
	const packet = { tab, version: 0, token: first.token, updates: [add(0, text)] };
	await json(await owner(packet));
	expect((await json(await owner(packet))).version).toBe(1);
	expect((await json(await owner({ tab }))).text).toBe(text);
});

it("follows a selected passage across editors without substituting identical or retyped text", async () => {
	const { host, chat, id, document, notes, owner } = await open();
	await json(await notes({ action: "document-access", id, document, revision: 1, agent: "edit" }));
	const tab = randomUUID();
	const { token } = await json(await owner({ tab }));
	const stored = await json(await owner({ tab, version: 0, token, updates: [add(0, "We go ✨. We go ✨.")] }));
	const passage = { from: 9, to: 16 };
	const ref = { id: document, version: 1, passage };
	const read = async () => {
		const outcome = await toolTurn(host, chat.id, "read_document", ref);
		expect(outcome.isError, outcome.text).toBe(false);
		return JSON.parse(outcome.text);
	};
	expect(await read()).toMatchObject({ passage, text: "We go ✨" });
	await json(
		await owner({ tab, version: 1, token: stored.token, updates: [add(9, "🛶 "), add(19, "!"), add(15, "all ")] }),
	);
	expect(await read()).toMatchObject({ version: 4, passage: { from: 12, to: 23 }, text: "We all go ✨" });
	const edit = (version: number, from: number, to: number, find: string) =>
		toolTurn(host, chat.id, "edit_document", { id: document, version, passage: { from, to }, find, replace: "Done" });
	expect((await edit(1, 9, 16, "We go ✨")).isError).toBe(true);
	expect((await edit(1, 9, 16, "We all go ✨")).isError).toBe(true);
	expect((await edit(1, 0, 7, "We go ✨")).isError).toBe(false);
	expect((await edit(4, 12, 23, "We all go ✨")).isError).toBe(false);
	expect((await json(await owner({ tab }))).text).toBe("Done. 🛶 Done!.");
	const result = await read();
	expect(result.passage).toBeNull();
	expect(result.text).toBeUndefined();
	expect((await edit(4, 12, 23, "Done")).isError).toBe(true);
});

it("validates a selection against the original emoji boundaries and access at the time of use", async () => {
	const { host, chat, id, document, notes, owner } = await open();
	await json(await notes({ action: "document-access", id, document, revision: 1, agent: "read" }));
	const tab = randomUUID();
	const { token } = await json(await owner({ tab }));
	const stored = await json(await owner({ tab, version: 0, token, updates: [add(0, "🛶hillside")] }));
	const read = (from: number, to: number, version = 1) =>
		toolTurn(host, chat.id, "read_document", { id: document, version, passage: { from, to } });
	expect((await read(1, 7)).isError).toBe(true);
	await json(await owner({ tab, token: stored.token, version: 1, updates: [add(0, "", 4), add(3, "", 6)] }));
	expect(JSON.parse((await read(0, 9)).text)).toMatchObject({ passage: { from: 0, to: 3 }, text: "lls" });
	for (const [from, to] of [
		[1, 6],
		[0, 1],
		[0, 11],
		[3, 3],
		[4, 3],
	] as const)
		expect((await read(from, to)).isError).toBe(true);
	await json(await notes({ action: "document-access", id, document, revision: 2, agent: "none" }));
	expect((await read(0, 9)).isError).toBe(true);
});

it("attaches distinct passage pointers in a private chat without reading the note into the prompt", async () => {
	const { host, chat, id, document, notes, owner, invite } = await open();
	const tab = randomUUID();
	const { token } = await json(await owner({ tab }));
	await json(await owner({ tab, version: 0, token, updates: [add(0, "North. South.")] }));
	const label = "Field guide (passage)";
	const first = {
		id: document,
		kind: "Passage",
		name: "Field guide",
		version: 1,
		passage: { from: 0, to: 5 },
		start: 0,
	};
	const second = { ...first, start: label.length + 1, passage: { from: 7, to: 12 } };
	const sendRef = () =>
		host.call(`/api/channels/${chat.id}/messages`, send({ content: `${label} ${label}`, mentions: [first, second] }));
	expect((await sendRef()).status).toBe(403);
	await json(await notes({ action: "document-access", id, document, revision: 1, agent: "read" }));
	const latest = await json(await owner({ tab }));
	const moved = await json(await owner({ tab, version: 1, token: latest.token, updates: [add(0, "🛶 ")] }));
	let seen = "";
	host.faux.setResponses([
		(context) => {
			seen = JSON.stringify(context.messages.at(-1)).replaceAll('\\"', '"');
			return fauxAssistantMessage("Reviewed.");
		},
	]);
	expect((await sendRef()).ok).toBe(true);
	await expect.poll(() => seen).toContain("read_document");
	expect(seen).not.toMatch(/North|South/);
	expect(seen).toContain(document);
	expect(seen).toContain('"from":3');
	expect(seen).toContain('"from":10');
	await expect.poll(() => host.live.runtime.isChannelRunning(chat.id)).toBe(false);
	await host.live.db.updateAgent(agentId, { enabledTools: ["read"] });
	expect((await sendRef()).status).toBe(403);
	await host.live.db.updateAgent(agentId, { enabledTools: ["read_document"] });
	await json(await owner({ tab, version: 2, token: moved.token, updates: [add(3, "North", 8)] }));
	expect((await sendRef()).status).toBe(409);
	await invite("Kim");
	expect((await sendRef()).status).toBe(403);
});

it("resumes a passage after restart, pages at whole characters and rejects a stale selection after log eviction", async () => {
	const { chat, id, document, notes, owner, restart } = await open();
	await json(await notes({ action: "document-access", id, document, revision: 1, agent: "edit" }));
	const tab = randomUUID();
	const { token } = await json(await owner({ tab }));
	const original = `${"a".repeat(5999)}🌈`;
	const { token: after } = await json(
		await owner({ tab, version: 0, token, updates: [add(0, `_${original}_`), add(1, "X")] }),
	);
	const again = await restart();
	const ref = { id: document, version: 1, passage: { from: 1, to: 1 + original.length } };
	const read = (args: Parameters<typeof toolTurn>[3]) => toolTurn(again, chat.id, "read_document", args);
	expect(JSON.parse((await read(ref)).text)).toMatchObject({
		passage: { from: 2, to: 2 + original.length },
		version: 2,
		text: "a".repeat(5999),
		nextStart: 6001,
	});
	for (const bad of [
		{ ...ref, start: 0 },
		{ id: document, passage: ref.passage },
		{ passage: ref.passage, version: 1 },
	])
		expect((await read(bad)).isError).toBe(true);
	expect(
		(
			await toolTurn(again, chat.id, "edit_document", {
				...ref,
				version: 2,
				find: "x",
				replace: "y",
				additional: [{ find: "X", replace: "Y" }],
			})
		).isError,
	).toBe(true);
	let current = after;
	for (let batch = 0; batch < 8; batch++) {
		const saved = await json(
			await owner({
				tab,
				token: current,
				version: 2 + 32 * batch,
				updates: Array.from({ length: 32 }, () => add(0, ".")),
			}),
		);
		current = saved.token;
	}
	expect((await read(ref)).isError).toBe(true);
});
