import { contentText, fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { expect, it } from "vitest";
import { requestHash } from "../server/message-receipts.js";
import { startServer, waitFor } from "../../../test/host/fixtures/test-server.js";

it("lists admitted inputs once, without expanding private context or treating them as delivered", async () => {
	const { server, api, faux } = await startServer();
	const { runtime, db } = server;
	const agentId = "agent-tome";
	const chat = await runtime.createChannel({ agentId });
	const other = await runtime.createChannel({ agentId });
	await db.skills.upsert({
		slug: "concise",
		title: "Short",
		instructions: "Private skill instructions",
		agentIds: [agentId],
		summary: "Brief",
	});
	const gate = Promise.withResolvers<void>();
	faux.setResponses([
		async () => {
			await gate.promise;
			return fauxAssistantMessage("The first task is complete.");
		},
		fauxAssistantMessage("Both changes are ready."),
	]);
	const input = {
		content: "Include travel costs.",
		delivery: "followUp" as const,
		requestId: "one",
		skillSlug: "concise",
	};
	const instruction = { content: "Use the shorter timeline.", delivery: "steer" as const, requestId: "two" };
	await runtime.sendMessage(chat.id, { content: "Make a budget." });
	try {
		const follow = await runtime.sendMessage(chat.id, input);
		const steer = await runtime.sendMessage(chat.id, instruction);
		expect((await runtime.sendMessage(chat.id, input)).submissionId).toBe(follow.submissionId);
		const expected = [
			{
				channelId: chat.id,
				submissionId: follow.submissionId,
				requestId: input.requestId,
				status: "queued",
				delivery: "followUp",
				content: input.content,
				skillSlug: "concise",
			},
			{
				channelId: chat.id,
				submissionId: steer.submissionId,
				requestId: instruction.requestId,
				status: "queued",
				delivery: "steer",
				content: instruction.content,
			},
		];
		const result = await api(`/api/channels/${chat.id}?history=page`);
		expect(result.data).toMatchObject({ messageQueue: expected, messages: [{ content: "Make a budget." }] });
		expect(JSON.stringify(result.data)).not.toContain("Private skill instructions");
		expect(await runtime.getChannelDetail(other.id)).not.toHaveProperty("messageQueue");
		expect(await runtime.getChannelDetail(chat.id, "transfer")).not.toHaveProperty("messageQueue");
	} finally {
		gate.resolve();
	}
	await waitFor(async () => !(await runtime.isChannelRunning(chat.id)) || undefined);
	const done = await runtime.getChannelDetail(chat.id);
	expect(done).not.toHaveProperty("messageQueue");
	expect(done?.messages.filter((m) => m.role === "user").map((m) => m.content)).toEqual([
		"Make a budget.",
		input.content,
		instruction.content,
	]);
});

it("separates steering from follow-up while the first tool waits for approval", async () => {
	const {
		server: { runtime, db },
		faux,
	} = await startServer();
	const chat = await runtime.createChannel({ agentId: "agent-tome", approvalMode: "ask_always" });
	const gate = Promise.withResolvers<void>();
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("write", { path: "poster.html", content: "Jan" }, { id: "poster" })]),
		async () => {
			await gate.promise;
			return fauxAssistantMessage("Updated the date.");
		},
		fauxAssistantMessage("Included the room."),
	]);
	await runtime.sendMessage(chat.id, { content: "Create the poster." });
	const approval = await waitFor(async () => (await db.approvals.list({ channelId: chat.id, status: "pending" }))[0]);
	await runtime.sendMessage(chat.id, { content: "Include the room.", delivery: "followUp" });
	await runtime.sendMessage(chat.id, { content: "Use February.", delivery: "steer" });
	try {
		await runtime.decideApproval(approval.id, "allow_once");
		await waitFor(async () => {
			const detail = await runtime.getChannelDetail(chat.id);
			return detail?.messages.some((m) => m.content === "Use February.") || undefined;
		});
		expect(await runtime.getChannelDetail(chat.id)).toMatchObject({
			messageQueue: [{ content: "Include the room.", delivery: "followUp" }],
		});
	} finally {
		gate.resolve();
	}
	await waitFor(async () => !(await runtime.isChannelRunning(chat.id)) || undefined);
	const done = await runtime.getChannelDetail(chat.id);
	expect(done?.messages.filter((m) => m.role === "user").map((m) => m.content)).toEqual([
		"Create the poster.",
		"Use February.",
		"Include the room.",
	]);
});

it("delivers each burst once at the correct step and settles the messages against the right answer", async () => {
	const {
		server: { runtime, db },
		api,
		faux,
	} = await startServer();
	const chat = await runtime.createChannel({ agentId: "agent-tome", approvalMode: "ask_always" });
	const pending = Promise.withResolvers<void>();
	const corrections = ["Use CAD.", "Use the Toronto rate."];
	const tasks = ["Make a receipt.", "Then create a copy."];
	const seen: string[][] = [];
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("write", { path: "estimate.txt", content: "Estimate" }, { id: "estimate" })]),
		async ({ messages }) => {
			seen.push(messages.flatMap((m) => (m.role === "user" ? [contentText(m.content)] : [])));
			await pending.promise;
			return fauxAssistantMessage("Updated estimate.");
		},
		({ messages }) => {
			seen.push(messages.flatMap((m) => (m.role === "user" ? [contentText(m.content)] : [])));
			return fauxAssistantMessage("Both copies are ready.");
		},
	]);
	const send = (content: string, delivery: "steer" | "followUp", requestId: string) =>
		runtime.sendMessage(chat.id, { content, delivery, requestId });
	const initial = await send("Draft an estimate.", "followUp", "estimate");
	const approval = await waitFor(async () => (await db.approvals.list({ channelId: chat.id, status: "pending" }))[0]);
	const waiting = [];
	const steering = [];
	for (const [i, content] of tasks.entries()) {
		waiting.push(await send(content, "followUp", `queue-${i}`));
		steering.push(await send(corrections[i] ?? "", "steer", `steer-${i}`));
	}
	try {
		await runtime.decideApproval(approval.id, "allow_once");
		await waitFor(async () => seen.length || undefined);
		expect(seen[0]?.slice(-2)).toEqual(corrections);
		expect((await runtime.getChannelDetail(chat.id))?.messageQueue?.map((m) => m.content)).toEqual(tasks);
	} finally {
		pending.resolve();
	}
	await waitFor(async () => !(await runtime.isChannelRunning(chat.id)) || undefined);
	expect(seen).toHaveLength(2);
	expect(seen[1]?.slice(-2)).toEqual(tasks);
	expect((await runtime.getChannelDetail(chat.id))?.messageQueue).toBeUndefined();
	for (const item of [initial, ...steering, ...waiting]) {
		const result = await api(`/api/channels/${chat.id}/submissions/${item.submissionId}`);
		expect(result.data).toMatchObject({
			status: "done",
			content: waiting.includes(item) ? "Both copies are ready." : "Updated estimate.",
		});
	}
});

it("retains an older follow-up when a newer steering input was delivered before Stop", async () => {
	const {
		server: { runtime, db },
		faux,
	} = await startServer();
	const chat = await runtime.createChannel({ agentId: "agent-tome", approvalMode: "ask_always" });
	faux.setResponses(
		["first", "second"].map((id) =>
			fauxAssistantMessage([fauxToolCall("write", { path: "poster.html", content: id }, { id })]),
		),
	);
	const approval = (id: string) =>
		waitFor(async () =>
			(await db.approvals.list({ channelId: chat.id, status: "pending" })).find((a) => a.toolCallId === id),
		);
	await runtime.sendMessage(chat.id, { content: "Make a poster." });
	const first = await approval("first");
	await runtime.sendMessage(chat.id, { content: "Add another page.", delivery: "followUp" });
	await runtime.sendMessage(chat.id, { content: "Change the date.", delivery: "steer" });
	await runtime.decideApproval(first.id, "allow_once");
	await approval("second");
	await runtime.stopChannel(chat.id);
	await waitFor(async () => !(await runtime.isChannelRunning(chat.id)) || undefined);
	expect((await runtime.getChannelDetail(chat.id))?.messageQueue).toMatchObject([
		{ content: "Add another page.", status: "unanswered" },
	]);
	faux.setResponses([fauxAssistantMessage("Finished.")]);
	await runtime.sendMessage(chat.id, { content: "Restart.", delivery: "steer" });
	await waitFor(async () => !(await runtime.isChannelRunning(chat.id)) || undefined);
	expect(await runtime.getChannelDetail(chat.id)).not.toHaveProperty("messageQueue");
});

it("keeps unplaced messages recoverable after stopping without silently sending them again", async () => {
	const {
		server: { runtime, db },
		faux,
	} = await startServer();
	const chat = await runtime.createChannel({ agentId: "agent-tome", approvalMode: "ask_always" });
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("write", { path: "note.txt", content: "Draft" }, { id: "draft" })]),
	]);
	await runtime.sendMessage(chat.id, { content: "Write the note." });
	await waitFor(async () => (await db.approvals.list({ channelId: chat.id, status: "pending" }))[0]);
	await runtime.sendMessage(chat.id, { content: "Set the date.", delivery: "steer" });
	await runtime.sendMessage(chat.id, { content: "Save a copy." });
	await runtime.stopChannel(chat.id);
	await waitFor(async () => !(await runtime.isChannelRunning(chat.id)) || undefined);
	const stopped = await runtime.getChannelDetail(chat.id);
	expect(stopped).toMatchObject({
		messageQueue: [
			{ content: "Set the date.", status: "unanswered" },
			{ content: "Save a copy.", status: "unanswered" },
		],
	});
	faux.setResponses([fauxAssistantMessage("Started over.")]);
	await runtime.sendMessage(chat.id, { content: "Start again." });
	await waitFor(async () => !(await runtime.isChannelRunning(chat.id)) || undefined);
	const resumed = await runtime.getChannelDetail(chat.id);
	expect(resumed).not.toHaveProperty("messageQueue");
	expect(resumed?.messages.filter((m) => m.role === "user").map((m) => m.content)).toEqual([
		"Write the note.",
		"Start again.",
	]);
});

it("lets the sender take back only waiting inputs, even after a lost receipt", async () => {
	const {
		api,
		server: { runtime, db },
		faux,
	} = await startServer();
	const chat = await runtime.createChannel({ agentId: "agent-tome", approvalMode: "ask_always" });
	const other = await runtime.createChannel({ agentId: "agent-tome" });
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("write", { path: "cover.html", content: "Draft" }, { id: "cover" })]),
	]);
	const started = await runtime.sendMessage(chat.id, { content: "Prepare the cover." });
	await waitFor(async () => (await db.approvals.list({ channelId: chat.id, status: "pending" }))[0]);
	const message = { content: "Add the old logo.", requestId: "old-logo", delivery: "steer" as const };
	const queued = await runtime.sendMessage(chat.id, message);
	const kept = await runtime.sendMessage(chat.id, { content: "Keep the date." });
	const retract = (id: number, target = chat.id) =>
		api(`/api/channels/${target}/submissions/${id}`, { method: "DELETE" });
	expect((await retract(started.submissionId)).status).toBe(409);
	expect((await retract(queued.submissionId, other.id)).status).toBe(404);
	const withdrawalFailure = async (fault: string, message: string) => {
		await db.sqlite.exec(`CREATE TEMP TRIGGER fault ${fault}`);
		try {
			await expect(runtime.withdrawMessage(chat.id, queued.submissionId)).rejects.toThrow(message);
			expect(await db.sqlite.get("SELECT status FROM tome_submissions WHERE id = ?", queued.submissionId)).toEqual({
				status: "queued",
			});
			expect(
				await db.sqlite.get("SELECT 1 FROM tome_app_withdrawals WHERE submission_id = ?", queued.submissionId),
			).toBeUndefined();
		} finally {
			await db.sqlite.exec("DROP TRIGGER fault");
		}
	};
	await withdrawalFailure(
		"BEFORE INSERT ON tome_app_withdrawals BEGIN SELECT RAISE(ABORT, 'receipt unavailable'); END",
		"receipt unavailable",
	);
	await withdrawalFailure(
		"BEFORE UPDATE OF status ON tome_submissions WHEN OLD.status = 'queued' AND NEW.status = 'unanswered' BEGIN SELECT RAISE(IGNORE); END",
		"Expected to write one submission row",
	);
	await withdrawalFailure(
		"AFTER UPDATE OF status ON tome_submissions WHEN OLD.status = 'queued' AND NEW.status = 'unanswered' BEGIN UPDATE tome_submissions SET status = 'queued', settlement_json = NULL WHERE id = NEW.id; END",
		"Missing withdrawn message.",
	);
	await withdrawalFailure(
		"BEFORE INSERT ON tome_app_withdrawals BEGIN SELECT RAISE(IGNORE); END",
		"Missing withdrawal receipt.",
	);
	await withdrawalFailure(
		"AFTER INSERT ON tome_app_withdrawals BEGIN DELETE FROM tome_app_withdrawals WHERE submission_id = NEW.submission_id; END",
		"Missing withdrawal receipt.",
	);
	expect((await runtime.getChannelDetail(chat.id))?.messageQueue?.map((m) => m.submissionId)).toEqual([
		queued.submissionId,
		kept.submissionId,
	]);
	const attempts = await Promise.all([retract(queued.submissionId), retract(queued.submissionId)]);
	expect(attempts.map((r) => r.status)).toEqual([200, 200]);
	expect((await retract(queued.submissionId)).status).toBe(200);
	expect((await runtime.sendMessage(chat.id, message)).submissionId).toBe(queued.submissionId);
	expect((await runtime.getChannelDetail(chat.id))?.messageQueue).toMatchObject([
		{ submissionId: kept.submissionId, fromOwner: true },
	]);
	expect(await runtime.isChannelRunning(chat.id)).toBe(true);
	await runtime.stopChannel(chat.id);
	await waitFor(async () => !(await runtime.isChannelRunning(chat.id)) || undefined);
	expect((await runtime.getChannelDetail(chat.id))?.messageQueue).toMatchObject([
		{ submissionId: kept.submissionId, status: "unanswered", fromOwner: true },
	]);
	expect((await retract(kept.submissionId)).status).toBe(409);
});

it("returns unsent work when Stop interrupts a hook after the answer", async () => {
	const {
		server: { runtime, db },
		faux,
	} = await startServer();
	let finishing = false;
	const release = Promise.withResolvers<void>();
	runtime.reloadExtensions([
		{
			name: "wait-after-answer",
			hooks: {
				async afterRun(_summary, api) {
					finishing = true;
					api.signal.addEventListener("abort", () => release.resolve(), { once: true });
					await release.promise;
					api.signal.throwIfAborted();
				},
			},
		},
	]);
	const chat = await runtime.createChannel({ agentId: "agent-tome", approvalMode: "ask_always" });
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("write", { path: "poster.html", content: "poster" }, { id: "poster" })]),
		fauxAssistantMessage("Printed the poster."),
		fauxAssistantMessage("Started over."),
	]);
	try {
		await runtime.sendMessage(chat.id, { content: "Make a poster." });
		const approval = await waitFor(
			async () => (await db.approvals.list({ channelId: chat.id, status: "pending" }))[0],
		);
		await runtime.sendMessage(chat.id, { content: "Then draft a note.", delivery: "followUp" });
		await runtime.sendMessage(chat.id, { content: "Print it now.", delivery: "steer" });
		await runtime.decideApproval(approval.id, "allow_once");
		await waitFor(async () => finishing || undefined);
		await runtime.sendMessage(chat.id, { content: "Send the note.", delivery: "followUp" });
		await runtime.stopChannel(chat.id);
	} finally {
		release.resolve();
	}
	await waitFor(async () => !(await runtime.isChannelRunning(chat.id)) || undefined);
	const stopped = await runtime.getChannelDetail(chat.id);
	expect(stopped?.messages.at(-1)?.content).toBe("Printed the poster.");
	expect(stopped?.messageQueue).toMatchObject([
		{ content: "Then draft a note.", status: "unanswered" },
		{ content: "Send the note.", status: "unanswered" },
	]);
	await runtime.sendMessage(chat.id, { content: "Start again." });
	await waitFor(async () => !(await runtime.isChannelRunning(chat.id)) || undefined);
	expect(await runtime.getChannelDetail(chat.id)).not.toHaveProperty("messageQueue");
});

it("recognizes saved message receipts despite key order and omitted draft fields", () => {
	const label = "é";
	const draft = {
		tools: ["b", "a"],
		body: { [label]: "é", 10: "b", ["__proto__"]: "text", 2: "a" },
		machine: undefined,
	};
	const receipt = requestHash(draft);
	expect(receipt).toBe("0fcbb4437351a6160c961525d262959ea0632e1ac304637ac8f67ffa5bd51291");
	expect(requestHash({ body: { ...draft.body }, tools: draft.tools })).toBe(receipt);
	expect(requestHash({ ...draft, tools: ["a", "b"] })).not.toBe(receipt);
});
