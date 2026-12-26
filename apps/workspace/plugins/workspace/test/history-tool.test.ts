import { expect, it, vi } from "vitest";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { conversationId, UserEntry } from "@tome/agent";
import { useChatHost } from "../../../test/support/chat-host.js";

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
