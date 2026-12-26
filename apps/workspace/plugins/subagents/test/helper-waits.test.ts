import { conversationId } from "@tome/agent";
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { createTomeServer } from "../../../src/http/http-server.js";
import { fauxAssistantMessage, fauxToolCall, fauxProvider } from "@tome/ai";
import { expect, it, vi } from "vitest";
import { startServer, waitFor, scriptCall } from "../../../test/host/fixtures/test-server.js";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { SubagentRuns } from "../server/lifecycle.js";

const agentId = "agent-tome";

it.each([false, true])("reconciles an idle helper after losing its observer, storage error %s", async (fail) => {
	const { server, faux } = await startServer();
	const { db, runtime } = server;
	await db.updateSettings({ askFirst: false });
	const parent = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const child = await runtime.createChannel({ agentId, startedBy: "subagent", parentChannelId: parent.id });
	faux.setResponses([fauxAssistantMessage("Exact answer")]);
	await runtime.sendMessage(child.id, { content: "Summarize the material." });
	await waitFor(async () => !(await runtime.isChannelRunning(child.id)) || undefined);
	const { id } = await db.createSubagent({
		parentChannelId: parent.id,
		childChannelId: child.id,
		parentAgentId: agentId,
		targetAgentId: agentId,
		kind: "subagent",
		role: "Summarize",
		task: "Summarize",
		readOnly: true,
	});
	const persist = db.updateSubagent.bind(db);
	const spy = vi
		.spyOn(db, "updateSubagent")
		.mockImplementationOnce((key, change) =>
			fail ? Promise.reject(new Error("Summary unavailable.")) : persist(key, change),
		);
	try {
		faux.setResponses([
			fauxAssistantMessage([scriptCall("check_subagent", { subagentId: id, wait: true }, "check")]),
			fauxAssistantMessage("Checked."),
		]);
		await runtime.sendMessage(parent.id, { content: "Find that answer." });
		await waitFor(async () => !(await runtime.isChannelRunning(parent.id)) || undefined);
		const answer = fail ? "Summary unavailable." : "Exact answer";
		const calls = expectPresent(await runtime.getChannelDetail(parent.id)).messages.flatMap((m) => m.toolCalls ?? []);
		expect(calls.find((t) => t.id === "check")?.result).toContain(answer);
		expect(await db.getSubagent(id)).toMatchObject(
			fail ? { status: "failed", error: answer } : { status: "completed", summary: answer },
		);
	} finally {
		spy.mockRestore();
	}
});

it.each(["approval", "user stop", "model abort"])("resumes a waiting status check after %s", async (action) => {
	const { server, faux } = await startServer();
	const { db, runtime } = server;
	await db.updateSettings({ askFirst: true });
	const parent = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const profile = expectPresent(await db.getAgent(agentId));
	await db.updateAgent(agentId, { enabledTools: profile.enabledTools.filter((t) => t !== "codemode") });
	const reply = async (ctx: { messages: readonly { role: string; content?: unknown }[] }) => {
		const leaf = ctx.messages.some((m) => m.role === "user" && JSON.stringify(m.content).includes("Prepare notes"));
		const results = ctx.messages.filter((m) => m.role === "toolResult");
		if (leaf) {
			if (!results.length)
				return fauxAssistantMessage([
					fauxToolCall("write", { path: "notes.txt", content: "One" }, { id: "notes" }),
				]);
			return action === "model abort"
				? fauxAssistantMessage("Partial notes", { stopReason: "aborted" })
				: fauxAssistantMessage("Notes prepared.");
		}
		if (!results.length)
			return fauxAssistantMessage([
				fauxToolCall("spawn_subagent", { role: "Recorder", task: "Prepare notes", wait: false }, { id: "launch" }),
			]);
		if (results.length === 1) {
			const [record] = await db.listSubagents(parent.id);
			return fauxAssistantMessage([
				fauxToolCall("check_subagent", { subagentId: expectPresent(record).id }, { id: "check" }),
			]);
		}
		return fauxAssistantMessage("Done.");
	};
	faux.setResponses(Array.from({ length: 5 }, () => reply));
	const parentRun = await runtime.sendMessage(parent.id, { content: "Take notes" });
	const request = await waitFor(async () =>
		(await db.approvals.list({ status: "pending" })).find((a) => a.toolCallId === "notes"),
	);
	await expect
		.poll(async () => (await runtime.taskGraph()).nodes.find((node) => node.runId === parentRun.runId)?.blocked)
		.toContainEqual({ kind: "children", runIds: [request.runId] });
	if (action === "user stop") await runtime.stopChannel(request.channelId);
	else await runtime.decideApproval(request.id, "allow_once");
	await waitFor(async () => !(await runtime.isChannelRunning(parent.id)) || undefined);
	const calls = expectPresent(await runtime.getChannelDetail(parent.id)).messages.flatMap((m) => m.toolCalls ?? []);
	const check = expectPresent(calls.find((t) => t.id === "check"));
	if (action === "approval")
		expect(check).toMatchObject({ isError: false, result: expect.stringContaining("Notes prepared.") });
	else {
		expect(check).toMatchObject({ isError: true, result: expect.stringContaining("cancelled") });
		expect(check.result).not.toContain("Partial notes");
		await expect
			.poll(async () => (await db.listSubagents(parent.id))[0])
			.toMatchObject({ status: "cancelled", summary: null });
	}
	expect((await db.approvals.get(request.id))?.status).toBe(action === "user stop" ? "cancelled" : "allow_once");
});

it("recovers an interrupted child with a missing chat and clears stale inbox items", async () => {
	const { server, dataDir } = await startServer();
	const parent = await server.runtime.createChannel({ agentId });
	const child = await server.runtime.createChannel({ agentId, startedBy: "subagent", parentChannelId: parent.id });
	const record = await server.db.createSubagent({
		parentChannelId: parent.id,
		childChannelId: child.id,
		parentAgentId: agentId,
		targetAgentId: agentId,
		kind: "subagent",
		role: "Check",
		task: "Assess",
		readOnly: true,
	});
	const parentId = conversationId(parent.runtimeConversationId);
	const key = "workspace.helper-replies";
	await server.runtime.store.putState(parentId, key, [{ id: "deleted-task" }], { forkPolicy: "initial" });
	await server.close();
	const backup = new DatabaseSync(join(dataDir, "tome.sqlite"), { enableForeignKeyConstraints: false });
	try {
		backup.prepare("DELETE FROM tome_app_channels WHERE id=?").run(child.id);
	} finally {
		backup.close();
	}
	const restored = await createTomeServer({ dataDir, port: 0, webDistDir: null, useLock: false });
	try {
		expect(await restored.db.getSubagent(record.id)).toMatchObject({
			status: "failed",
			error: expect.stringMatching(/no longer exists/),
		});
		const model = fauxProvider({
			provider: "faux-a2a",
			models: [{ id: "faux-1", name: "Faux 1", reasoning: false }],
		});
		restored.auth.models.setProvider(model.provider);
		model.setResponses([fauxAssistantMessage("Ready.")]);
		await restored.runtime.sendMessage(parent.id, { content: "Continue." });
		await waitFor(async () => !(await restored.runtime.isChannelRunning(parent.id)) || undefined);
		expect(await restored.runtime.store.getState(parentId, key)).toEqual([]);
	} finally {
		await restored.close();
	}
});

it.each(["wait", "send", "configure"])("unblocks %s with a clear error if the helper is canceled", async (action) => {
	vi.stubEnv("TOME_MACHINES", "studio");
	try {
		const { server, faux } = await startServer();
		const { db, runtime } = server;
		await db.updateSettings({ askFirst: true });
		const profile = expectPresent(await db.getAgent(agentId));
		await db.updateAgent(agentId, {
			enabledTools: [...profile.enabledTools.filter((t) => t !== "codemode"), "remote_command"],
		});
		const parent = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		const next = async (ctx: { messages: readonly { role: string; content?: unknown }[] }) => {
			const leaf = ctx.messages.some(
				(m) => m.role === "user" && JSON.stringify(m.content).includes("Wait to write"),
			);
			if (leaf)
				return fauxAssistantMessage([
					fauxToolCall("write", { path: "later.txt", content: "Not yet" }, { id: "later" }),
				]);
			if (ctx.messages.filter((m) => m.role === "toolResult").length === 1) {
				await waitFor(async () =>
					(await db.approvals.list({ status: "pending" })).find((a) => a.toolCallId === "later"),
				);
				const change =
					action === "configure"
						? { machine: "studio" }
						: action === "send"
							? { message: "Change the title." }
							: {};
				return fauxAssistantMessage([
					fauxToolCall(
						"message_subagent",
						{ action, name: "writer", wait: true, ...change },
						{ id: "await-child" },
					),
				]);
			}
			return fauxAssistantMessage("Stopped waiting.");
		};
		faux.setResponses([
			fauxAssistantMessage([
				fauxToolCall(
					"spawn_subagent",
					{ role: "Author", name: "writer", task: "Wait to write", wait: false },
					{ id: "create" },
				),
			]),
			next,
			next,
			next,
		]);
		await runtime.sendMessage(parent.id, { content: "Delegate." });
		await waitFor(async () => (await db.sqlite.get("SELECT 1 FROM tome_engine_waiters")) || undefined);
		const child = expectPresent((await db.listSubagents(parent.id))[0]);
		await runtime.stopChannel(child.childChannelId);
		await waitFor(async () => !(await runtime.isChannelRunning(parent.id)) || undefined);
		const calls = expectPresent(await runtime.getChannelDetail(parent.id)).messages.flatMap((m) => m.toolCalls ?? []);
		expect(calls.find((t) => t.id === "await-child")).toMatchObject({
			isError: true,
			result: expect.stringMatching(/did not (complete|finish)/),
		});
		expect((await db.getSubagent(child.id))?.status).toBe("cancelled");
	} finally {
		vi.unstubAllEnvs();
	}
});

const name = "writer";

async function startWriter({ server, faux }: Awaited<ReturnType<typeof startServer>>, parentId: string) {
	const { db, runtime } = server;
	faux.setResponses([
		fauxAssistantMessage([
			fauxToolCall("spawn_subagent", { role: "Writer", name, task: "Outline" }, { id: "launch" }),
		]),
		fauxAssistantMessage("Earlier answer."),
		fauxAssistantMessage("Ready."),
	]);
	const launch = await runtime.sendMessage(parentId, { content: "Start a writer." });
	const runId = expectPresent(launch.runId);
	const child = await waitFor(async () => {
		if (await runtime.isChannelRunning(parentId)) return undefined;
		if ((await runtime.taskGraph()).nodes.some((node) => node.runId === runId)) return undefined;
		const [writer] = await db.listSubagents(parentId);
		return writer?.finishedAt ? writer : undefined;
	});
	expect(child.summary).toBe("Earlier answer.");
	return child;
}

it("reports the latest reply after a user continues a finished helper thread", async () => {
	const host = await startServer();
	const {
		server: { runtime, db },
		faux,
	} = host;
	await db.updateSettings({ askFirst: false });
	const parent = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const child = await startWriter(host, parent.id);
	const other = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const namesake = await startWriter(host, other.id);
	const input = { content: "Review the draft.", requestId: "review" };
	faux.setResponses([
		fauxAssistantMessage("Draft reviewed."),
		fauxAssistantMessage([scriptCall("message_subagent", { action: "wait", name }, "collect")]),
		fauxAssistantMessage("Collected."),
	]);
	const submitted = await runtime.sendMessage(child.childChannelId, input);
	await waitFor(async () => !(await runtime.isChannelRunning(child.childChannelId)) || undefined);
	await runtime.sendMessage(parent.id, { content: "Check on the writer." });
	await waitFor(async () => !(await runtime.isChannelRunning(parent.id)) || undefined);
	const calls = expectPresent(await runtime.getChannelDetail(parent.id)).messages.flatMap((m) => m.toolCalls ?? []);
	expect(calls.find((c) => c.id === "collect")?.result).toContain("Draft reviewed.");
	const finished = expectPresent(await db.getSubagent(child.id));
	expect(finished).toMatchObject({ status: "completed", error: null, summary: "Draft reviewed." });
	const replay = await runtime.sendMessage(child.childChannelId, input);
	expect(replay.submissionId).toBe(submitted.submissionId);
	expect(await db.getSubagent(child.id)).toEqual(finished);
	expect(await db.getSubagent(namesake.id)).toEqual(namesake);
});

it("recovers a direct helper message committed before its observer started", async () => {
	const host = await startServer();
	const { server, dataDir, faux } = host;
	const parent = await server.runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const child = await startWriter(host, parent.id);
	faux.setResponses([fauxAssistantMessage("Revised answer.")]);
	const observer = vi.spyOn(SubagentRuns.prototype, "restart").mockRejectedValueOnce(new Error("Unavailable"));
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	try {
		const input = { content: "Revise the answer.", requestId: "revise" };
		const receipt = await server.runtime.sendMessage(child.childChannelId, input);
		expect(warning).toHaveBeenCalledWith("Could not refresh the helper after sending.");
		await waitFor(async () => !(await server.runtime.isChannelRunning(child.childChannelId)) || undefined);
		const retry = await server.runtime.sendMessage(child.childChannelId, input);
		expect(retry.submissionId).toBe(receipt.submissionId);
		expect(observer).toHaveBeenCalledOnce();
	} finally {
		warning.mockRestore();
		observer.mockRestore();
	}
	expect(await server.db.getSubagent(child.id)).toMatchObject({ finishedAt: null, summary: null });
	await server.close();
	const restored = await createTomeServer({ dataDir, port: 0, webDistDir: null, useLock: false });
	try {
		await expect
			.poll(() => restored.db.getSubagent(child.id))
			.toMatchObject({
				status: "completed",
				summary: "Revised answer.",
			});
	} finally {
		await restored.close();
	}
});

it("keeps a saved helper answer when refreshing its status fails and follows the next reply", async () => {
	const host = await startServer();
	const { db, runtime } = host.server;
	const parent = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const child = await startWriter(host, parent.id);
	host.faux.setResponses([fauxAssistantMessage("First revision."), fauxAssistantMessage("Final draft.")]);
	const refresh = vi.spyOn(db, "getSubagent").mockRejectedValueOnce(new Error("Read unavailable"));
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	try {
		await runtime.sendMessage(child.childChannelId, { content: "Revise the draft." });
		await expect.poll(() => warning.mock.calls.flat()).toContain("Could not refresh the helper result.");
	} finally {
		warning.mockRestore();
		refresh.mockRestore();
	}
	expect(await db.getSubagent(child.id)).toMatchObject({ status: "completed", summary: "First revision." });
	await runtime.sendMessage(child.childChannelId, { content: "Finish the draft." });
	await expect.poll(() => db.getSubagent(child.id)).toMatchObject({ status: "completed", summary: "Final draft." });
});

it.each([
	["direct", "before"],
	["direct", "after"],
	["send", "before"],
	["send", "after"],
	["stop first", "before"],
	["stop first", "after"],
	["stop latest", "before"],
	["stop latest", "after"],
])("keeps the latest helper status (%s, new message %s the previous summary write)", async (source, timing) => {
	const host = await startServer();
	const { server, faux } = host;
	const { db, runtime } = server;
	await db.updateSettings({ askFirst: true });
	const profile = expectPresent(await db.getAgent(agentId));
	await db.updateAgent(agentId, { enabledTools: profile.enabledTools.filter((t) => t !== "codemode") });
	const parent = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const child = await startWriter(host, parent.id);
	const message = "Save the draft.";
	const send = fauxToolCall("message_subagent", { action: "send", name, message }, { id: "send" });
	faux.setResponses([
		source === "stop first"
			? fauxAssistantMessage([fauxToolCall("write", { path: "old.txt", content: "Old" }, { id: "old" })])
			: fauxAssistantMessage("First revision."),
		...(source === "send" ? [fauxAssistantMessage([send])] : []),
		fauxAssistantMessage([fauxToolCall("write", { path: "draft.txt", content: "New" }, { id: "draft" })]),
		fauxAssistantMessage("Draft saved."),
		fauxAssistantMessage("Collected."),
	]);
	const held = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const returned = Promise.withResolvers<void>();
	const update = db.updateSubagent.bind(db);
	const spy = vi.spyOn(db, "updateSubagent").mockImplementationOnce(async (id, patch) => {
		const saved = timing === "after" ? await update(id, patch) : undefined;
		held.resolve();
		await release.promise;
		const row = saved ?? (await update(id, patch));
		returned.resolve();
		return row;
	});
	try {
		await runtime.sendMessage(child.childChannelId, { content: "Revise the draft." });
		if (source === "stop first") {
			await waitFor(async () =>
				(await db.approvals.list({ status: "pending" })).find((r) => r.toolCallId === "old"),
			);
			await runtime.stopChannel(child.childChannelId);
		}
		await held.promise;
		await runtime.sendMessage(source === "send" ? parent.id : child.childChannelId, { content: message });
		const approval = await waitFor(async () =>
			(await db.approvals.list({ status: "pending" })).find((r) => r.toolCallId === "draft"),
		);
		release.resolve();
		await returned.promise;
		const helper = async () => (await runtime.getChannelDetail(parent.id))?.subagents[0];
		expect(await helper()).toMatchObject({ status: "waiting_approval", summary: null, finishedAt: null });
		if (source === "stop latest") {
			await runtime.stopChannel(child.childChannelId);
			await expect.poll(helper).toMatchObject({ status: "cancelled", summary: null });
		} else {
			await runtime.decideApproval(approval.id, "allow_once");
			await expect.poll(helper).toMatchObject({ status: "completed", summary: "Draft saved." });
		}
		expect((await db.approvals.get(approval.id))?.status).toBe(source === "stop latest" ? "cancelled" : "allow_once");
		if (source === "send") {
			await waitFor(async () => !(await runtime.isChannelRunning(parent.id)) || undefined);
			const calls = expectPresent(await runtime.getChannelDetail(parent.id)).messages.flatMap(
				(m) => m.toolCalls ?? [],
			);
			expect(calls.find((call) => call.id === "send")?.result).toBe("Draft saved.");
		}
	} finally {
		release.resolve();
		spy.mockRestore();
	}
});

it.each(["first", "second"])("keeps a stop on the %s turn when the first result read stalls", async (stopped) => {
	const host = await startServer();
	const { server, faux } = host;
	const { db, runtime } = server;
	await db.updateSettings({ askFirst: true });
	const parent = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const child = await startWriter(host, parent.id);
	const channel = child.childChannelId;
	const conversation = expectPresent(await db.getChannel(channel)).runtimeConversationId;
	const write = fauxAssistantMessage([fauxToolCall("write", { path: "draft.txt", content: "New" }, { id: "draft" })]);
	const answer = fauxAssistantMessage("Revision.");
	faux.setResponses(stopped === "first" ? [write, answer] : [answer, write]);

	const held = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const latest = runtime.store.latestEntryId.bind(runtime.store);
	const spy = vi.spyOn(runtime.store, "latestEntryId").mockImplementation(async (id) => {
		const entry = await latest(id);
		if (id === conversation && !(await runtime.store.getActiveRun(id))) {
			spy.mockRestore();
			held.resolve();
			await release.promise;
		}
		return entry;
	});
	try {
		for (const turn of ["first", "second"]) {
			await runtime.sendMessage(channel, { content: turn === stopped ? "Save the draft." : "Revise it." });
			if (turn === stopped) {
				const request = await waitFor(async () =>
					(await db.approvals.list({ status: "pending" })).find((r) => r.toolCallId === "draft"),
				);
				expect((await db.getSubagent(child.id))?.status).toBe("waiting_approval");
				await runtime.stopChannel(channel);
				expect((await db.approvals.get(request.id))?.status).toBe("cancelled");
			}
			if (turn === "first") await held.promise;
		}
		await waitFor(async () => !(await runtime.isChannelRunning(channel)) || undefined);
		release.resolve();
		const expected =
			stopped === "first"
				? { status: "completed", summary: "Revision.", error: null }
				: { status: "cancelled", summary: null, error: "Cancelled" };
		await expect.poll(async () => (await runtime.getChannelDetail(parent.id))?.subagents[0]).toMatchObject(expected);
	} finally {
		release.resolve();
		spy.mockRestore();
	}
});

it.each(["wait", "send", "steer"])(
	"returns the answer to %s across restart when the helper gets more work",
	async (action) => {
		const host = await startServer();
		const { server, faux, dataDir } = host;
		const { db, runtime } = server;
		await db.updateSettings({ askFirst: true });
		const profile = expectPresent(await db.getAgent(agentId));
		await db.updateAgent(agentId, { enabledTools: profile.enabledTools.filter((t) => t !== "codemode") });
		const parent = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
		const child = await startWriter(host, parent.id);

		const content = "Save the draft.";
		const write = fauxAssistantMessage([
			fauxToolCall("write", { path: "draft.txt", content: "First" }, { id: "draft" }),
		]);
		const args =
			action === "wait"
				? { action, name }
				: { action: "send", name, message: action === "steer" ? "Keep it short." : content };
		const ask = fauxAssistantMessage([fauxToolCall("message_subagent", args, { id: "collect" })]);
		faux.setResponses([
			...(action === "send" ? [ask, write] : [write, ask]),
			fauxAssistantMessage("Returned early."),
		]);
		if (action === "send") await runtime.sendMessage(parent.id, { content: "Ask the writer to save." });
		else await runtime.sendMessage(child.childChannelId, { content });
		const approval = await waitFor(async () =>
			(await db.approvals.list({ status: "pending" })).find((r) => r.toolCallId === "draft"),
		);
		if (action !== "send") await runtime.sendMessage(parent.id, { content: "Follow up with the writer." });
		const parked = await waitFor(async () => {
			if (await db.sqlite.get("SELECT 1 FROM tome_engine_waiters WHERE target_run_id = ?", approval.runId))
				return "waiting";
			if (await runtime.isChannelRunning(parent.id)) return undefined;
			const detail = expectPresent(await runtime.getChannelDetail(parent.id));
			return detail.messages.flatMap((m) => m.toolCalls ?? []).find((t) => t.id === "collect")?.result;
		});
		expect(parked).toBe("waiting");
		const pending = { status: "waiting_approval", finishedAt: null, summary: null };
		expect(await db.getSubagent(child.id)).toMatchObject(pending);
		await server.close();

		const restored = await createTomeServer({ dataDir, port: 0, webDistDir: null, useLock: false });
		try {
			expect(await restored.db.getSubagent(child.id)).toMatchObject(pending);
			const model = fauxProvider({ provider: "faux-a2a", models: [{ id: "faux-1", name: "Faux 1" }] });
			restored.auth.models.setProvider(model.provider);
			model.setResponses([
				fauxAssistantMessage("Draft saved."),
				fauxAssistantMessage("Later answer."),
				fauxAssistantMessage("Collected."),
			]);
			const later = await restored.runtime.sendMessage(child.childChannelId, {
				content: "Review a different file.",
				delivery: "followUp",
			});
			const get = restored.db.getSubagent.bind(restored.db);
			vi.spyOn(restored.db, "getSubagent").mockImplementationOnce(async (id) => {
				await waitFor(async () => (await restored.runtime.store.getSubmission(later.submissionId))?.settlement);
				return get(id);
			});
			await restored.runtime.decideApproval(approval.id, "allow_once");
			await waitFor(async () => !(await restored.runtime.isChannelRunning(parent.id)) || undefined);
			const messages = expectPresent(await restored.runtime.getChannelDetail(child.childChannelId)).messages;
			expect(messages.flatMap((m) => m.toolCalls ?? []).filter((call) => call.id === "draft")).toHaveLength(1);
			expect(messages.filter((m) => m.role === "assistant" && m.content).map((m) => m.content)).toEqual([
				"Earlier answer.",
				"Draft saved.",
				"Later answer.",
			]);
			const parentMessages = expectPresent(await restored.runtime.getChannelDetail(parent.id)).messages;
			const calls = parentMessages.flatMap((m) => m.toolCalls ?? []).filter((call) => call.id === "collect");
			expect(calls).toMatchObject([{ isError: false }]);
			const result = expectPresent(calls[0]?.result);
			if (action === "wait")
				expect(JSON.parse(result)).toEqual({ status: "completed", error: null, summary: "Draft saved." });
			else expect(result).toBe("Draft saved.");
			await expect
				.poll(() => restored.db.getSubagent(child.id))
				.toMatchObject({
					status: "completed",
					summary: "Later answer.",
				});
		} finally {
			await restored.close();
		}
	},
);

it("follows a waiting message that reaches the writer after the current answer", async () => {
	const host = await startServer();
	const { server, faux } = host;
	const { db, runtime } = server;
	await db.updateSettings({ askFirst: false });
	const parent = await runtime.createChannel({ agentId, approvalMode: "auto_approve" });
	const child = await startWriter(host, parent.id);
	const release = Promise.withResolvers<void>();
	const ready = Promise.withResolvers<void>();
	faux.setResponses([
		async () => {
			ready.resolve();
			await release.promise;
			return fauxAssistantMessage("First answer.");
		},
		fauxAssistantMessage([scriptCall("message_subagent", { action: "send", name, message: "New task." }, "collect")]),
		fauxAssistantMessage("Requested answer."),
		fauxAssistantMessage("Collected."),
	]);
	try {
		await runtime.sendMessage(child.childChannelId, { content: "First task." });
		await ready.promise;
		await runtime.sendMessage(parent.id, { content: "Ask the writer a new question." });
		await waitFor(async () =>
			(await runtime.getChannelDetail(child.childChannelId))?.messageQueue?.find(
				(item) => item.content === "New task.",
			),
		);
	} finally {
		release.resolve();
	}
	await waitFor(async () => !(await runtime.isChannelRunning(parent.id)) || undefined);
	const calls = expectPresent(await runtime.getChannelDetail(parent.id)).messages.flatMap((m) => m.toolCalls ?? []);
	expect(calls.find((c) => c.id === "collect")?.result).toContain("Requested answer.");
});
