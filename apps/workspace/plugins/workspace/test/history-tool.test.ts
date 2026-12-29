import { expect, it, vi } from "vitest";
import { fauxAssistantMessage, fauxText, fauxThinking, fauxToolCall } from "@tome/ai";
import { AssistantEntry, CompactionEntry, conversationId, UserEntry } from "@tome/agent";
import { useChatHost } from "../../../test/support/chat-host.js";
import { toolTurn } from "../../../test/support/tool-turn.js";

const { start } = useChatHost();

it("finds visible skill and file names without indexing the model-only contents of an empty message", async () => {
	const { live, faux, call } = await start();
	const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
	await live.db.skills.upsert({
		slug: "polish",
		title: "Polish",
		summary: "Edit a draft",
		instructions: "Silent rubric",
		agentIds: [],
	});
	const upload = await call("/api/attachments", {
		method: "POST",
		body: JSON.stringify({
			channelId: chat.id,
			filename: "notes.txt",
			mimeType: "text/plain",
			dataBase64: Buffer.from("Silent draft").toString("base64"),
		}),
	});
	expect(upload.status).toBe(201);
	let modelInput: unknown;
	let answer: unknown;
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("search_history", { query: "Silent" }, { id: "find" })], {
			stopReason: "toolUse",
		}),
		(ctx) => {
			modelInput = ctx.messages.findLast((m) => m.role === "user")?.content;
			answer = ctx.messages.findLast((m) => m.role === "toolResult")?.content;
			return fauxAssistantMessage("Done");
		},
	]);
	await live.runtime.sendMessage(chat.id, {
		content: "",
		skillSlug: "polish",
		attachmentIds: [(await upload.json()).id],
	});
	await vi.waitFor(() => expect(answer).toBeDefined(), { timeout: 6000 });
	expect(modelInput).toContain("Silent rubric");
	expect(modelInput).toContain("Silent draft");
	expect(answer).toEqual([{ type: "text", text: '{"hits":[]}' }]);
	expect(await live.db.searchGlobal("Silent")).toEqual({ messages: [] });
	for (const name of ["notes.txt", "/polish"])
		expect((await live.db.searchGlobal(name)).messages).toMatchObject([
			{ role: "user", snippet: expect.stringContaining(name) },
		]);
});

it("recalls other private chats only within the requested profile and project and denies shared sessions", async () => {
	const { live, faux, call } = await start({
		phone: { origin: "https://owner.example.test", port: 0, sharing: true },
	});
	const { runtime, db } = live;
	const project = await db.createProject({ name: "Comets", projectMachine: "" });
	const profile = await db.createProfile({ name: "Clerk" });
	const chat = () => runtime.createChannel({ agentId: project.id });
	const before = await chat();
	const cross = await runtime.createChannel({ agentId: project.id, profileId: profile.id });
	const personal = await runtime.createChannel({ agentId: "agent-tome" });
	const active = await chat();
	for (const [channel, note] of [
		[before, "private"],
		[cross, "otherprofile"],
		[personal, "otherproject"],
		[active, "current"],
	] as const) {
		await runtime.store.appendEntries(conversationId(channel.runtimeConversationId), [
			{ kind: UserEntry.kind, timestamp: 1, data: { displayText: `topaz ${note}` } },
		]);
	}
	// A newer result in another profile must not displace a permitted match at the page limit.
	await runtime.store.appendEntries(
		conversationId(cross.runtimeConversationId),
		Array.from({ length: 10 }, () => ({
			kind: UserEntry.kind,
			timestamp: 2,
			data: { displayText: "topaz otherprofile" },
		})),
	);
	async function recall(id: string, workspace = false) {
		let reply = "";
		faux.setResponses([
			fauxAssistantMessage(
				[fauxToolCall("search_history", { query: "topaz", ...(workspace && { scope: "workspace" }) }, { id })],
				{ stopReason: "toolUse" },
			),
			(ctx) => {
				reply = JSON.stringify(ctx.messages.filter((m) => m.role === "toolResult").at(-1));
				return fauxAssistantMessage("Checked");
			},
		]);
		await runtime.sendMessage(active.id, { content: "Find my earlier message." });
		await vi.waitFor(
			async () => {
				expect(await runtime.isChannelRunning(active.id)).toBe(false);
				expect(reply).toBeTruthy();
			},
			{ timeout: 6000 },
		);
		return reply;
	}
	const own = await recall("one");
	expect(own).toContain("topaz current");
	expect(own).not.toContain("topaz private");
	const other = await recall("two", true);
	expect(other).toContain("topaz private");
	expect(other).not.toMatch(/otherprofile|otherproject|entryId/);
	const invite = await call(`/api/channels/${personal.id}/sharing`, {
		method: "POST",
		body: JSON.stringify({ role: "viewer", name: "Reviewer" }),
	});
	expect(invite.ok).toBe(true);
	const member = new URL((await invite.json()).url).pathname.split("/").at(-1);
	const share = (role: "viewer" | "remove") =>
		call(`/api/channels/${before.id}/sharing/access`, {
			method: "PUT",
			body: JSON.stringify({ scope: "conversation", members: [member], group: "", role }),
		});
	expect((await share("viewer")).ok).toBe(true);
	const inherited = await recall("inherited", true);
	expect(inherited).toContain("topaz current");
	expect(inherited).not.toContain("topaz private");
	expect((await share("remove")).ok).toBe(true);
	expect(await recall("removed", true)).toContain("topaz private");
	for (const target of [before, active]) {
		expect(
			(
				await call(`/api/channels/${target.id}/sharing`, {
					method: "POST",
					body: JSON.stringify({ role: "viewer", name: "Visitor" }),
				})
			).ok,
		).toBe(true);
		const next = await recall(target.id, true);
		expect(next).not.toContain("topaz private");
		if (target === active) expect(next).not.toContain("topaz current");
	}
}, 20000);

it("quotes visible originals by hit, range and pre-compaction tail within this private conversation", async () => {
	const host = await start();
	const { runtime } = host.live;
	const chat = await runtime.createChannel({ agentId: "agent-tome" });
	const other = await runtime.createChannel({ agentId: "agent-tome" });
	const id = conversationId(chat.runtimeConversationId);
	const [foreign] = await runtime.store.appendEntries(conversationId(other.runtimeConversationId), [
		{ kind: UserEntry.kind, data: { displayText: "other chat" } },
	]);
	const quote = `Question\n${"z".repeat(5990)}🪴end`;
	const [first, second, kept] = await runtime.store.appendEntries(id, [
		{ kind: UserEntry.kind, data: { displayText: quote, note: "hidden note" } },
		{
			kind: AssistantEntry.kind,
			model: [fauxAssistantMessage([fauxText("Early answer"), fauxThinking("hidden reasoning")])],
		},
		{ kind: UserEntry.kind, data: { displayText: "In context" } },
	]);
	if (!first || !second || !kept || !foreign) throw new Error("Missing chat history");
	const tail = await toolTurn(host, chat.id, "search_history", { read: { beforeContext: true } });
	expect(tail.isError, tail.text).toBe(false);
	expect(JSON.parse(tail.text).entries).toEqual([]);
	await runtime.store.appendEntries(id, [
		{
			kind: CompactionEntry.kind,
			head: kept.id,
			model: [{ role: "user", content: "Summary only", timestamp: 1 }],
			data: { reason: "manual" },
		},
	]);
	const lookup = async (args: Parameters<typeof toolTurn>[3]) => {
		const result = await toolTurn(host, chat.id, "search_history", args);
		expect(result.isError, result.text).toBe(false);
		expect(result.text).not.toMatch(/hidden|other chat|Summary only/);
		return JSON.parse(result.text);
	};
	const { hits } = await lookup({ query: "Question" });
	expect(hits).toMatchObject([{ entryId: first.id, role: "user" }]);
	const { entries } = await lookup({ read: { entries: [hits[0].entryId] } });
	expect(entries[0].nextStart).toBe(6000);
	expect(entries[0].text).toBe(quote.slice(0, -3));
	const rest = await lookup({ read: { entries: [first.id], start: entries[0].nextStart } });
	expect(entries[0].text + rest.entries[0].text).toBe(quote);
	expect(await lookup({ read: { entries: [second.id, foreign.id, second.id] } })).toMatchObject({
		entries: [{ entryId: second.id, role: "assistant", text: "Early answer" }],
	});
	const range = await lookup({ read: { from: first.id, through: kept.id }, limit: 2 });
	expect(range.entries.map((item: { entryId: number }) => item.entryId)).toEqual([first.id, second.id]);
	expect(range.nextEntryId).toBe(kept.id);
	const next = await lookup({ read: { from: range.nextEntryId, through: kept.id } });
	expect(next.entries).toMatchObject([{ entryId: kept.id, text: "In context" }]);
	expect(next.nextEntryId).toBeUndefined();
	const prior = await lookup({ read: { beforeContext: true }, limit: 1 });
	expect(prior.entries).toMatchObject([{ entryId: second.id, text: "Early answer" }]);
	for (const args of [
		{ read: { from: kept.id, through: first.id } },
		{ read: { entries: [first.id] }, scope: "workspace" },
		{ read: { entries: [first.id] }, query: "Question" },
		{ read: { entries: [first.id, second.id], start: 1 } },
		{ read: { entries: [] } },
		{},
	])
		expect((await toolTurn(host, chat.id, "search_history", args)).isError).toBe(true);
});

it("rechecks private access when a guest is invited after history was offered", async () => {
	const { live, faux, call } = await start({
		phone: { origin: "https://owner.example.test", port: 0, sharing: true },
	});
	const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
	const [entry] = await live.runtime.store.appendEntries(conversationId(chat.runtimeConversationId), [
		{ kind: UserEntry.kind, data: { displayText: "private quotation" } },
	]);
	if (!entry) throw new Error("Missing chat history");
	let invited = false;
	let result: { failed: boolean; content: string } | undefined;
	faux.setResponses([
		async () => {
			const invitation = await call(`/api/channels/${chat.id}/sharing`, {
				method: "POST",
				body: JSON.stringify({ role: "viewer", name: "Reviewer" }),
			});
			invited = invitation.ok;
			return fauxAssistantMessage(
				[fauxToolCall("search_history", { read: { entries: [entry.id] } }, { id: "quote" })],
				{ stopReason: "toolUse" },
			);
		},
		(ctx) => {
			const answer = ctx.messages.findLast((m) => m.role === "toolResult");
			if (answer?.role === "toolResult")
				result = { failed: answer.isError, content: JSON.stringify(answer.content) };
			return fauxAssistantMessage("Done");
		},
	]);
	await live.runtime.sendMessage(chat.id, { content: "Quote the original." });
	await expect.poll(() => live.runtime.isChannelRunning(chat.id)).toBe(false);
	expect(invited).toBe(true);
	expect(result?.failed).toBe(true);
	expect(result?.content).not.toContain("private quotation");
});
