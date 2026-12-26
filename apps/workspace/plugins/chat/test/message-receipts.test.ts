import { channel } from "node:diagnostics_channel";
import { SqliteDurableEngine } from "@tome/engine-sqlite";
import { AGENT_STATE_NS, UserEntry, conversationId } from "@tome/agent";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@tome/ai";
import { describe, expect, it, vi } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";

describe("chat sends", () => {
	const { start, stop } = useChatHost();
	function post(call: Awaited<ReturnType<typeof start>>["call"], path: string, body: object) {
		return call(path, { method: "POST", body: JSON.stringify(body) });
	}

	it("reopens a waiting thread with its queue, preserving cancellations and delivery order", async () => {
		const { live, faux } = await start();
		const { id } = await live.runtime.createChannel({ agentId: "agent-tome", approvalMode: "ask_always" });
		faux.setResponses([
			fauxAssistantMessage([fauxToolCall("write", { path: "title.txt", content: "Schedule" }, { id: "cover" })]),
		]);
		await live.runtime.sendMessage(id, { content: "Write the title." });
		const approval = await vi.waitFor(
			async () => {
				const [pending] = await live.db.approvals.list({ channelId: id, status: "pending" });
				if (!pending) throw new Error("Waiting for the title approval");
				return pending.id;
			},
			{ timeout: 5000 },
		);
		const follow = { content: "List the dates.", delivery: "followUp" as const, requestId: "dates" };
		const queued = await live.runtime.sendMessage(id, follow);
		const withdrawn = await live.runtime.sendMessage(id, { content: "Delete the schedule.", requestId: "obsolete" });
		await live.runtime.sendMessage(id, { content: "Use May.", delivery: "steer", requestId: "month" });
		const path = `/api/channels/${id}/submissions/${withdrawn.submissionId}`;
		await live.runtime.withdrawMessage(id, withdrawn.submissionId);
		await stop();
		const reopened = await start();
		const { runtime } = reopened.live;
		expect((await reopened.call(path, { method: "DELETE" })).status).toBe(200);
		expect((await runtime.sendMessage(id, follow)).submissionId).toBe(queued.submissionId);
		expect((await runtime.getChannelDetail(id))?.messageQueue).toMatchObject([
			{ content: "List the dates.", delivery: "followUp", requestId: "dates" },
			{ content: "Use May.", delivery: "steer", requestId: "month" },
		]);
		reopened.faux.setResponses([fauxAssistantMessage("Wrote the title."), fauxAssistantMessage("Dates listed.")]);
		await runtime.decideApproval(approval, "allow_once");
		await vi.waitFor(
			async () => {
				const snapshot = await runtime.getChannelDetail(id);
				expect(snapshot?.messages.at(-1)?.content).toBe("Dates listed.");
				expect(snapshot?.messageQueue).toBeUndefined();
				expect(snapshot?.messages.filter((m) => m.role === "user").map((m) => m.content)).toEqual([
					"Write the title.",
					"Use May.",
					"List the dates.",
				]);
			},
			{ timeout: 5000 },
		);
	});

	it.each(["before", "at", "latest"])(
		"recovers an accepted %s fork across concurrent retries and a restart",
		async (position) => {
			const { live, call } = await start();
			const source = await live.runtime.createChannel({ agentId: "agent-tome", allowedTools: ["read"] });
			const id = conversationId(source.runtimeConversationId);
			const append = (displayText: string) =>
				live.runtime.store.appendEntries(id, [{ kind: UserEntry.kind, data: { displayText } }]);
			const [entry] = await append("First");
			if (!entry) throw new Error("Missing first entry");
			const path = `/api/channels/${source.id}/fork`;
			const request = {
				requestId: "retry",
				atEntryId: position === "before" ? 0 : position === "at" ? entry.id : undefined,
			};
			const [one, two] = await Promise.all([post(call, path, request), post(call, path, request)]);
			expect([one.status, two.status]).toEqual([201, 201]);
			const first = await one.json();
			expect((await two.json()).id).toBe(first.id);
			await append("Later");
			await stop();
			const reopened = await start();
			const saved = await (await post(reopened.call, path, request)).json();
			expect(saved.id).toBe(first.id);
			const detail = await reopened.live.runtime.getChannelDetail(saved.id);
			expect(detail?.messages.map((message) => message.content)).toEqual(position === "before" ? [] : ["First"]);
			expect(await reopened.live.runtime.listChannels()).toHaveLength(2);
			await reopened.live.runtime.deleteChannel(first.id);
			expect((await post(reopened.call, path, request)).status).toBe(410);
			expect(await reopened.live.runtime.listChannels()).toHaveLength(1);
		},
	);

	it("rejects a fork receipt from another source, boundary, caller or permission context", async () => {
		const origin = "https://phone.example.test";
		const { live, call } = await start({ phone: { origin, port: 0 } });
		const { runtime, db } = live;
		const source = await runtime.createChannel({ agentId: "agent-tome", approvalMode: "ask_always" });
		const other = await runtime.createChannel({ agentId: "agent-tome", approvalMode: "ask_always" });
		const path = `/api/channels/${source.id}/fork`;
		const body = { requestId: "fork-1", atEntryId: 0 };
		const branch = await (await post(call, path, body)).json();
		expect(branch.parentChannelId).toBe(source.id);
		expect((await post(call, path, { requestId: "invalid!" })).status).toBe(400);
		expect((await post(call, `/api/channels/${other.id}/fork`, body)).status).toBe(409);
		expect((await post(call, path, { requestId: body.requestId })).status).toBe(409);
		const phone = `http://127.0.0.1:${live.phonePort}`;
		const { code } = await (await call("/api/devices/pair", { method: "POST" })).json();
		const paired = await fetch(`${phone}/pair`, {
			method: "POST",
			headers: { origin },
			body: new URLSearchParams({ name: "Test phone", code }),
			redirect: "manual",
		});
		const cookie = paired.headers.get("set-cookie")?.split(";")[0];
		if (!cookie) throw new Error("Expected a paired test session");
		const mobile = (requestId: string) =>
			fetch(phone + path, {
				method: "POST",
				headers: { origin, cookie },
				body: JSON.stringify({ ...body, requestId }),
			});
		expect((await mobile(body.requestId)).status).toBe(409);
		const own = await (await mobile("phone-fork")).json();
		expect(own.parentChannelId).toBe(source.id);
		expect((await (await mobile("phone-fork")).json()).id).toBe(own.id);
		expect((await post(call, path, { ...body, requestId: "phone-fork" })).status).toBe(409);
		await db.updateChannel(source.id, { approvalMode: "auto_approve" });
		expect((await post(call, path, body)).status).toBe(409);
		await db.updateChannel(source.id, { approvalMode: "ask_always" });
		await db.changeTools("agent-tome", { read: false });
		expect((await post(call, path, body)).status).toBe(409);
		await db.changeTools("agent-tome", { read: true });
		expect((await post(call, path, body)).status).toBe(201);
		await db.updateChannel(branch.id, { approvalMode: "auto_approve" });
		expect((await post(call, path, body)).status).toBe(409);
		expect((await db.getChannel(branch.id))?.approvalMode).toBe("auto_approve");
		expect(await runtime.listChannels()).toHaveLength(4);
	});

	it("accepts simultaneous retries once, recovers the same receipts after restart and allows intentional repeats", async () => {
		const { call, live, faux } = await start();
		let calls = 0;
		const answer = () => fauxAssistantMessage(`answer ${++calls}`);
		faux.setResponses([answer, answer, answer, answer]);
		const opening = { message: "Hello", requestId: "first" };
		const create = async () => {
			const response = await post(call, "/api/channels", opening);
			expect(response.status).toBe(201);
			return response.json();
		};
		const [first, retry] = await Promise.all([create(), create()]);
		expect(retry.channel.id).toBe(first.channel.id);
		expect(first.submissionId).toBeTypeOf("number");
		expect(retry.submissionId).toBe(first.submissionId);
		const id = first.channel.id;
		await expect.poll(() => live.runtime.isChannelRunning(id)).toBe(false);
		const path = `/api/channels/${id}/messages`;
		const next = { content: "Hello", requestId: "next" };
		const second = await (await post(call, path, next)).json();
		expect(second.submissionId).not.toBe(first.submissionId);
		await expect.poll(() => live.runtime.isChannelRunning(id)).toBe(false);
		expect(calls).toBe(2);
		await stop();
		const reopened = await start();
		reopened.faux.setResponses([answer, answer]);
		const created = await (await post(reopened.call, "/api/channels", opening)).json();
		expect(created.channel.id).toBe(id);
		expect(created.submissionId).toBe(first.submissionId);
		expect((await (await post(reopened.call, path, next)).json()).submissionId).toBe(second.submissionId);
		expect((await post(reopened.call, path, { ...next, content: "changed" })).status).toBe(409);
		expect((await post(reopened.call, "/api/channels", { ...opening, readOnly: true })).status).toBe(409);
		expect(await reopened.live.runtime.listChannels()).toHaveLength(1);
		expect(await reopened.live.runtime.isChannelRunning(id)).toBe(false);
		expect(calls).toBe(2);
		expect((await post(reopened.call, path, { ...next, requestId: "again" })).status).toBe(200);
		await expect.poll(() => calls).toBe(3);
		await expect.poll(() => reopened.live.runtime.isChannelRunning(id)).toBe(false);
		await reopened.live.runtime.deleteChannel(id);
		expect((await post(reopened.call, "/api/channels", opening)).status).toBe(410);
		expect(await reopened.live.runtime.listChannels()).toHaveLength(0);
	});

	it("replays an accepted opening after its selected model becomes unavailable", async () => {
		const { live, call, faux } = await start();
		const { provider, id: modelId } = faux.getModel();
		faux.setResponses([fauxAssistantMessage("Saved")]);
		const opening = { requestId: "lost", message: "Hello", provider, modelId };
		const accepted = await (await post(call, "/api/channels", opening)).json();
		await expect.poll(() => live.runtime.isChannelRunning(accepted.channel.id)).toBe(false);
		live.auth.models.deleteProvider(provider);
		const replay = await post(call, "/api/channels", opening);
		expect(replay.status).toBe(201);
		expect(await replay.json()).toMatchObject({
			channel: { id: accepted.channel.id },
			submissionId: accepted.submissionId,
		});
		expect((await post(call, "/api/channels", { ...opening, requestId: "new" })).status).toBe(400);
		expect(await live.runtime.listChannels()).toHaveLength(1);
		live.auth.models.setProvider(faux.provider);
		faux.setResponses([fauxAssistantMessage("Updated")]);
		const next = await post(call, "/api/channels", { ...opening, requestId: "new", message: "Updated request" });
		expect(next.status).toBe(201);
		const created = await next.json();
		await expect.poll(() => live.runtime.isChannelRunning(created.channel.id)).toBe(false);
	});

	it("does not roll back newer settings when a client retries an older message", async () => {
		const { live, call, faux } = await start();
		const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
		const path = `/api/channels/${chat.id}/messages`;
		const body = { requestId: "request1", content: "Hello", thinkingLevel: "low" };
		faux.setResponses([fauxAssistantMessage("Ready")]);
		const accepted = await (await post(call, path, body)).json();
		await expect.poll(() => live.runtime.isChannelRunning(chat.id)).toBe(false);
		const update = await call(`/api/channels/${chat.id}`, {
			method: "PATCH",
			body: JSON.stringify({ thinkingLevel: "high" }),
		});
		expect(update.status).toBe(200);
		const id = conversationId(chat.runtimeConversationId);
		const state = await live.runtime.store.getState(id, AGENT_STATE_NS);
		expect(state).toMatchObject({ thinkingLevel: "high" });
		expect((await (await post(call, path, body)).json()).submissionId).toBe(accepted.submissionId);
		expect(await live.runtime.store.getState(id, AGENT_STATE_NS)).toEqual(state);
		expect((await live.db.getChannel(chat.id))?.thinkingLevel).toBe("high");
	});

	it("retrieves the answer for the requested submission even when another client has finished a later turn", async () => {
		const { live, call, faux } = await start();
		const options = { agentId: "agent-tome" };
		const chat = await live.runtime.createChannel(options);
		const other = await live.runtime.createChannel(options);
		faux.setResponses([fauxAssistantMessage("first answer"), fauxAssistantMessage("second answer")]);
		const first = await (await post(call, `/api/channels/${chat.id}/messages`, { content: "first" })).json();
		await expect.poll(() => live.runtime.isChannelRunning(chat.id)).toBe(false);
		await live.runtime.sendMessage(chat.id, { content: "second" });
		await expect.poll(() => live.runtime.isChannelRunning(chat.id)).toBe(false);
		const result = (id: string) => call(`/api/channels/${id}/submissions/${first.submissionId}`);
		expect((await result(other.id)).status).toBe(404);
		expect(await (await result(chat.id)).json()).toEqual({ status: "done", content: "first answer" });
	});

	it("skips attachments with unreadable metadata without hiding valid files", async () => {
		const { live } = await start();
		const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
		const upload = (filename: string) =>
			live.db.createAttachment({
				channelId: chat.id,
				filename,
				sizeBytes: 1,
				diskPath: filename,
				mimeType: "text/plain",
				modality: "document",
			});
		const broken = await upload("corrupt.txt");
		const valid = await upload("ok.txt");
		await live.db.sqlite.run("UPDATE tome_app_attachments SET modality = 'unsupported' WHERE id = ?", broken.id);
		expect(await live.db.getAttachment(broken.id)).toBeUndefined();
		expect(await live.db.getAttachment(valid.id)).toEqual(valid);
		expect((await live.db.listChatFiles(".txt")).map((file) => file.id)).toEqual([valid.id]);
	});

	it("refuses an incomplete set of attachments before changing the model or admitting a message", async () => {
		const { live, call, faux } = await start();
		const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
		const filepath = "/api/attachments";
		const upload = await post(call, filepath, {
			filename: "note.txt",
			mimeType: "text/plain",
			dataBase64: "dGVzdA==",
		});
		expect(upload.status).toBe(201);
		const file = await upload.json();
		let calls = 0;
		faux.setResponses([() => fauxAssistantMessage(String(++calls))]);
		const path = `/api/channels/${chat.id}/messages`;
		for (const response of [
			await post(call, path, { content: "Inspect", attachmentIds: [file.id, "missing"] }),
			await post(call, "/api/channels", { attachmentIds: ["missing"] }),
		]) {
			expect(response.status).toBe(400);
			expect((await response.json()).error).toMatch(/reattach/i);
		}
		expect((await live.db.getAttachment(file.id))?.channelId).toBeNull();
		expect(await live.runtime.listChannels()).toHaveLength(1);
		const alt = fauxProvider({ provider: "other", models: [{ id: "alternate", name: "Alternate" }] });
		live.auth.models.setProvider(alt.provider);
		const state = () => live.runtime.store.getState(conversationId(chat.runtimeConversationId), AGENT_STATE_NS);
		const previous = await state();
		const rejected = await post(call, path, {
			content: "Hi",
			provider: "other",
			modelId: "alternate",
			skillSlug: "missing",
		});
		expect(rejected.status).toBe(400);
		expect(await state()).toEqual(previous);
		expect((await live.runtime.getChannelDetail(chat.id))?.messages).toEqual([]);
		expect(calls).toBe(0);
	});
});

describe("interrupted model replies", () => {
	const { start, stop } = useChatHost();

	it("lets the chat deadline govern slow response headers and gaps in streamed text", async () => {
		const { live, faux } = await start();
		const requests: unknown[] = [];
		const capture = (event: unknown) => requests.push(event);
		const http = channel("undici:request:create");
		faux.setResponses([
			async (_, options) => {
				http.subscribe(capture);
				try {
					const request = options?.fetch ?? fetch;
					await (await request(`${live.url}/api/health?model`)).text();
					await (await fetch(`${live.url}/api/health?other`)).text();
				} finally {
					http.unsubscribe(capture);
				}
				return fauxAssistantMessage("Received");
			},
		]);
		const { id } = await live.runtime.createChannel({ agentId: "agent-tome" });
		await live.runtime.sendMessage(id, { content: "Check the connection" });
		await expect.poll(() => live.runtime.isChannelRunning(id)).toBe(false);
		expect((await live.runtime.getChannelDetail(id))?.messages.at(-1)?.content).toBe("Received");
		const budget = 60 * 60_000;
		expect(requests).toContainEqual({
			request: expect.objectContaining({ path: "/api/health?model", headersTimeout: budget, bodyTimeout: budget }),
		});
		expect(requests).toContainEqual({
			request: expect.objectContaining({
				path: "/api/health?other",
				headersTimeout: undefined,
				bodyTimeout: undefined,
			}),
		});
	});

	it("renews the idle deadline as a chat provider streams reply chunks", async () => {
		const { live } = await start();
		const slow = fauxProvider({
			provider: "slow",
			models: [{ id: "paced", name: "Paced" }],
			tokenSize: { min: 1, max: 1 },
			tokensPerSecond: 1 / 240,
		});
		live.auth.models.setProvider(slow.provider);
		const chat = await live.runtime.createChannel({ agentId: "agent-tome", provider: "slow", modelId: "paced" });
		const started = vi.fn(() => fauxAssistantMessage("All done."));
		slow.setResponses([started]);
		vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
		try {
			await live.runtime.sendMessage(chat.id, { content: "Check the result." });
			await vi.waitFor(() => expect(started).toHaveBeenCalledOnce(), { timeout: 8_000 });
			// Three chunks spaced four minutes apart exceed the idle limit in total.
			await vi.advanceTimersByTimeAsync(12 * 60_000);
		} finally {
			vi.useRealTimers();
		}
		await expect.poll(() => live.runtime.isChannelRunning(chat.id)).toBe(false);
		const detail = await live.runtime.getChannelDetail(chat.id);
		expect(detail).not.toHaveProperty("modelTimeout");
		expect(detail?.messages.at(-1)?.content).toBe("All done.");
		expect(started).toHaveBeenCalledOnce();
	});

	it("cancels a silent provider, keeps one receipt and restores the timeout after restarting", async () => {
		const { live, faux } = await start();
		const stopped = vi.fn();
		const silent = vi.fn(async () => {
			await new Promise((resolve) => setTimeout(resolve, 12 * 60_000));
			return fauxAssistantMessage("Late answer");
		});
		faux.setResponses([
			(_context, options) => {
				options?.signal?.addEventListener("abort", stopped, { once: true });
				return silent();
			},
		]);
		const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
		vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
		try {
			await live.runtime.sendMessage(chat.id, { content: "Check the result." });
			await vi.waitFor(() => expect(silent).toHaveBeenCalledOnce(), { timeout: 8_000 });
			await vi.advanceTimersByTimeAsync(6 * 60_000);
			expect(stopped).not.toHaveBeenCalled();
			await vi.advanceTimersByTimeAsync(6 * 60_000);
			expect(stopped).toHaveBeenCalledOnce();
		} finally {
			vi.useRealTimers();
		}
		await expect.poll(() => live.runtime.isChannelRunning(chat.id)).toBe(false);
		await stop();
		const { live: reopened } = await start();
		const detail = await reopened.runtime.getChannelDetail(chat.id);
		expect(silent).toHaveBeenCalledOnce();
		expect(detail?.messages.map((item) => item.content)).toEqual(["Check the result."]);
		expect(detail?.modelTimeout).toContain("heartbeat for 600000ms");
		await reopened.runtime.store.appendEntries(conversationId(chat.runtimeConversationId), [
			{ kind: UserEntry.kind, data: { displayText: "New message without a receipt." } },
		]);
		expect(await reopened.runtime.getChannelDetail(chat.id)).not.toHaveProperty("modelTimeout");
	});

	it.each([0, 81])("restores only the timed-out input after %i tool calls and a restart", async (count) => {
		const error = count
			? "Step turn:1:model:1 missed its heartbeat for 600000ms"
			: "Step turn:0:model:1 timed out after 300000ms";
		const register = SqliteDurableEngine.prototype.register;
		using failedModel = vi.spyOn(SqliteDurableEngine.prototype, "register").mockImplementation(function (
			this: SqliteDurableEngine,
			{ workflows, activities },
		) {
			const model = activities["turn.callModel"];
			if (!model) return register.call(this, { workflows, activities });
			register.call(this, {
				workflows,
				activities: {
					...activities,
					"turn.callModel": async (input, context) => {
						if (count && context.stepKey === "turn:0:model:1") return model(input, context);
						throw new Error(error);
					},
				},
			});
		});
		const { live, faux: provider } = await start();
		if (count) {
			const calls = Array.from({ length: count }, (_, i) =>
				fauxToolCall("read", { path: "notes.md" }, { id: `read-${i}` }),
			);
			provider.setResponses([fauxAssistantMessage(calls, { stopReason: "toolUse" })]);
		}
		const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
		await live.runtime.sendMessage(chat.id, { content: "Inspect the project." });
		await vi.waitFor(async () => expect(await live.runtime.isChannelRunning(chat.id)).toBe(false), {
			timeout: 10_000,
		});
		failedModel.mockRestore();
		await stop();
		const { live: reopened, faux } = await start();
		const page = await reopened.runtime.getChannelDetail(chat.id, "page");
		if (count) {
			expect(page?.earlierThrough).toBeDefined();
			expect(page?.messages.some((message) => message.role === "user")).toBe(false);
			expect(page?.messages.at(-1)?.toolCalls).toHaveLength(count);
		}
		expect(page).toHaveProperty("modelTimeout", error);
		expect(await reopened.runtime.getChannelDetail(chat.id, "transfer")).not.toHaveProperty("modelTimeout");
		const other = await reopened.runtime.createChannel({ agentId: "agent-tome" });
		expect(await reopened.runtime.getChannelDetail(other.id)).not.toHaveProperty("modelTimeout");
		faux.setResponses([fauxAssistantMessage("The page is ready.")]);
		await reopened.runtime.sendMessage(chat.id, { content: "Continue from there." });
		await expect
			.poll(async () => (await reopened.runtime.getChannelDetail(chat.id))?.messages.at(-1)?.content)
			.toBe("The page is ready.");
		expect(await reopened.runtime.getChannelDetail(chat.id)).not.toHaveProperty("modelTimeout");
	});
});
