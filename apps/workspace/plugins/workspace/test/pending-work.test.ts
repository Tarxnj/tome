import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { existsSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import { defineCheckpointTask, defineExtension, defineTool } from "@tome/agent";
import { Type } from "typebox";
import { PendingWorkSchema, readSchema } from "@tome/shared";
import { expect, it, vi, onTestFinished } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";

const { start } = useChatHost();
const endpoint = "/api/diagnostics/tasks";

it("inspects a real blocked approval and removes its tasks after it resumes", async () => {
	const { live, call, faux } = await start();
	expect((await fetch(live.url + endpoint)).status).toBe(401);
	const initial = await call(endpoint);
	expect(initial.status).toBe(200);
	for (const filter of [
		"after=not-an-id",
		"waitFrom=8",
		"stepBefore=42",
		"focus=1234567890123456&stepBefore=0",
		"focus=1234567890123456&stepBefore=1&waitFrom=2",
		"focus=1234567890123456&waitFrom=-1",
		"focus=1234567890123456&waitFrom=1.5",
		"focus=1234567890123456&related=1234567890123456",
		"after=1234567890123456&after=1234567890123456",
		"profile=secret",
	])
		expect((await call(`${endpoint}?${filter}`)).status).toBe(400);
	expect(await initial.json()).toMatchObject({ tasks: [], truncated: false });
	expect((await call(endpoint, { method: "POST", body: "{}" })).status).toBe(405);
	const chat = await live.runtime.createChannel({ agentId: "agent-tome", approvalMode: "ask_always" });
	faux.setResponses([
		fauxAssistantMessage(
			[fauxToolCall("write", { path: "private-file.txt", content: "private-content" }, { id: "private-call" })],
			{ stopReason: "toolUse" },
		),
		fauxAssistantMessage("Finished privately."),
	]);
	await live.runtime.sendMessage(chat.id, { content: "private-prompt" });
	const approval = await vi.waitFor(async () => {
		const [item] = await live.db.approvals.list({ channelId: chat.id, status: "pending" });
		if (!item) throw new Error("Waiting for approval");
		return item;
	});
	await vi.waitFor(async () => {
		const report = await (await call(endpoint)).json();
		expect(report.tasks).toContainEqual(
			expect.objectContaining({
				channelId: chat.id,
				profileId: chat.profileId,
				status: "suspended",
				waits: expect.arrayContaining([expect.objectContaining({ kind: "approval" })]),
			}),
		);
		expect(JSON.stringify(report)).not.toMatch(/private-|privately|write|approval\.response/);
		expect(JSON.stringify(report)).not.toContain(live.db.dataDir);
		expect(JSON.stringify(report)).not.toContain(live.token);
		expect(JSON.stringify(report)).not.toContain(approval.runId);
	});
	const sample = readSchema(PendingWorkSchema, await (await call(endpoint)).json());
	const current = sample.tasks.find((task) => task.steps > 0);
	expect(current).toBeDefined();
	expect(current?.journal).toBeUndefined();
	const focused = readSchema(PendingWorkSchema, await (await call(`${endpoint}?focus=${current?.id}`)).json());
	expect(focused.tasks[0]?.journal?.entries.length).toBeGreaterThan(0);
	expect(focused.tasks[0]?.journal?.entries[0]?.id).toBe(current?.lastStep);
	expect(JSON.stringify(focused)).not.toMatch(/private-|privately|write|approval\.response/);
	await live.runtime.decideApproval(approval.id, "deny");
	await expect.poll(async () => (await (await call(endpoint)).json()).tasks).toEqual([]);
});

it.each(["timer", "signal"] as const)(
	"distinguishes a real %s wait from its parent dependency and refreshes after timeout",
	async (kind) => {
		const deadline = Date.now() + 3000;
		const pause = defineTool({
			name: "inspection_wait",
			description: "Wait for inspection",
			parameters: Type.Object({}),
			replay: "safe",
			async execute(_args, api) {
				return api.wake
					? { output: [{ type: "text", text: "private-result" }] }
					: {
							kind: "sleep",
							until: deadline,
							...(kind === "signal" && { signals: [{ signal: "private-signal", key: "private-key" }] }),
							checkpoint: { path: "/private/checkpoint" },
						};
			},
		});
		const { live, call, faux } = await start({
			extensions: [defineExtension({ name: "inspection-wait", tools: [pause] })],
		});
		await live.db.updateAgent("agent-tome", { enabledTools: ["codemode", "inspection_wait"] });
		const chat = await live.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
		faux.setResponses([
			fauxAssistantMessage([fauxToolCall("codemode", { code: "return await tools.inspection_wait({})" })], {
				stopReason: "toolUse",
			}),
			fauxAssistantMessage("Done."),
		]);
		await live.runtime.sendMessage(chat.id, { content: "private-request" });
		const report = await vi.waitFor(async () => {
			const result = readSchema(PendingWorkSchema, await (await call(endpoint)).json());
			expect(result.tasks).toContainEqual(
				expect.objectContaining({
					waits: expect.arrayContaining([expect.objectContaining({ kind, at: deadline })]),
				}),
			);
			const child = result.tasks.find((task) => task.parent && task.waits.some((wait) => wait.kind === kind));
			expect(child).toBeDefined();
			expect(result.tasks.find((task) => task.id === child?.parent)?.dependencies).toContain(child?.id);
			return result;
		});
		const nested = report.tasks.find((task) => task.parent && task.waits.some((wait) => wait.kind === kind));
		expect(nested).toBeDefined();
		const parent = report.tasks.find((task) => task.id === nested?.parent);
		expect(parent?.children).toContain(nested?.id);
		expect(parent?.dependencies).toContain(nested?.id);
		expect(parent?.waits).toContainEqual(
			expect.objectContaining({ kind: "children", step: expect.stringMatching(/^[a-f0-9]{16}$/) }),
		);
		if (kind === "signal") {
			expect(nested?.waits).toContainEqual(
				expect.objectContaining({ kind: "signal", step: expect.stringMatching(/^[a-f0-9]{16}$/) }),
			);
			expect(nested?.waits.some((wait) => wait.kind === "timer")).toBe(false);
		}
		expect(JSON.stringify(report)).not.toMatch(/private|codemode|checkpoint|"signals"\s*:|tool\.nested/);
		await expect
			.poll(async () => readSchema(PendingWorkSchema, await (await call(endpoint)).json()).tasks, { timeout: 5000 })
			.toEqual([]);
	},
);

it("reports a model retry timer without mistaking it for a signal deadline", async () => {
	const { live, call, faux } = await start();
	const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
	faux.setResponses([fauxAssistantMessage("", { stopReason: "error", errorMessage: "429 private limit" })]);
	await live.runtime.sendMessage(chat.id, { content: "private retry request" });
	await vi.waitFor(async () => {
		const report = readSchema(PendingWorkSchema, await (await call(endpoint)).json());
		expect(report.tasks).toContainEqual(
			expect.objectContaining({
				lastStep: expect.stringMatching(/^[a-f0-9]{16}$/),
				waits: expect.arrayContaining([expect.objectContaining({ kind: "timer", at: expect.any(Number) })]),
			}),
		);
		expect(JSON.stringify(report)).not.toMatch(/private|\b429\b/);
	});
	await live.runtime.stopChannel(chat.id);
	await expect.poll(async () => (await (await call(endpoint)).json()).tasks).toEqual([]);
});

it("denies paired and invited viewers before consulting host task state", async () => {
	const origin = "https://inspection.example.test";
	const { live, call } = await start({ phone: { origin, port: 0, sharing: true } });
	const phone = `http://127.0.0.1:${live.phonePort}`;
	const { code } = await (await call("/api/devices/pair", { method: "POST" })).json();
	const paired = await fetch(`${phone}/pair`, {
		method: "POST",
		headers: { origin },
		body: new URLSearchParams({ name: "Inspector", code }),
		redirect: "manual",
	});
	expect(paired.status).toBe(303);
	const cookie = paired.headers.get("set-cookie")?.split(";")[0] ?? "";
	expect(cookie).not.toBe("");
	const graph = vi.spyOn(live.runtime, "taskGraph");
	for (const method of ["GET", "POST", "DELETE"]) {
		expect((await fetch(phone + endpoint, { method, headers: { cookie, origin } })).status).toBe(403);
	}
	expect((await fetch(phone + endpoint, { headers: { "x-tome-token": live.token } })).status).toBe(401);
	expect((await fetch(live.url + endpoint, { headers: { cookie } })).status).toBe(401);
	const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
	const invite = await call(`/api/channels/${chat.id}/sharing`, {
		method: "POST",
		body: JSON.stringify({ name: "Viewer", role: "viewer" }),
	});
	const link = new URL((await invite.json()).url);
	const joined = await fetch(`${phone}/api${link.pathname}/join`, {
		method: "POST",
		headers: { origin },
		body: JSON.stringify({ token: link.hash.slice(1) }),
	});
	expect(joined.status).toBe(200);
	const guest = joined.headers.get("set-cookie")?.split(";")[0] ?? "";
	expect(guest).not.toBe("");
	expect((await fetch(phone + endpoint, { headers: { cookie: guest, origin } })).status).toBe(401);
	expect(graph).not.toHaveBeenCalled();
});

const privateFolders = process.platform === "linux" && existsSync("/usr/bin/bwrap");

it.each(privateFolders ? ["shared", "private"] : ["shared"])(
	"inspects active and idle chats in %s folders without starting another worker",
	async (folders) => {
		const { live, call } = await start({
			isolateWorkspaces: folders === "private",
			useLock: true,
			sessionWorkers: true,
		});
		const idle = await live.runtime.createChannel({ agentId: "agent-tome" });
		const before = await (await call("/api/diagnostics/workers")).json();
		expect(before.pool.workers).toEqual([]);
		const initial = await (await call(endpoint)).json();
		expect(initial).toMatchObject({ tasks: [], truncated: false });
		expect(initial).not.toHaveProperty("isolated");
		const after = await (await call("/api/diagnostics/workers")).json();
		expect(after.pool.workers).toEqual([]);
		const model = createServer(async (req, res) => {
			let body = "";
			for await (const chunk of req) body += chunk;
			const { messages } = JSON.parse(body);
			const done = messages.at(-1).role === "tool";
			const delta = done
				? { content: "Finished." }
				: {
						tool_calls: [
							{
								index: 0,
								id: "private-call",
								type: "function",
								function: {
									name: "write",
									arguments: JSON.stringify({ path: "private-file.txt", content: "private-content" }),
								},
							},
						],
					};
			res.writeHead(200, { "content-type": "text/event-stream" });
			for (const [part, finish] of [
				[{ role: "assistant", ...delta }, null],
				[{}, done ? "stop" : "tool_calls"],
			])
				res.write(
					`data: ${JSON.stringify({ id: "fixture", object: "chat.completion.chunk", created: 1, model: "fixture", choices: [{ index: 0, delta: part, finish_reason: finish }] })}\n\n`,
				);
			res.end("data: [DONE]\n\n");
		});
		model.listen(0, "127.0.0.1");
		await once(model, "listening");
		onTestFinished(() => new Promise<void>((resolve) => model.close(() => resolve())));
		const address = model.address();
		if (!address || typeof address === "string") throw new Error("Missing local provider port");
		await live.auth.saveCustomEndpoint({
			id: "inspection-worker",
			name: "Inspection",
			baseUrl: `http://127.0.0.1:${address.port}/v1`,
			models: ["fixture"],
			defaultModel: "fixture",
			apiKey: "private-key",
		});
		await live.db.updateSettings({ defaultProvider: "inspection-worker", defaultModel: "fixture" });
		const active = await live.runtime.createChannel({ agentId: "agent-tome", approvalMode: "ask_always" });
		await live.runtime.sendMessage(active.id, { content: "private-request" });
		const approval = await vi.waitFor(
			async () => {
				const [item] = await live.db.approvals.list({ channelId: active.id, status: "pending" });
				if (!item) throw new Error("Waiting for worker approval");
				return item;
			},
			{ timeout: 15000 },
		);
		await vi.waitFor(async () => {
			const report = readSchema(PendingWorkSchema, await (await call(endpoint)).json());
			expect(report.tasks).toContainEqual(
				expect.objectContaining({ channelId: active.id, waits: expect.arrayContaining([{ kind: "approval" }]) }),
			);
			expect(JSON.stringify(report)).not.toMatch(/private-|inspection-worker/);
		});
		const workers = async () =>
			(await (await call("/api/diagnostics/workers")).json()).pool.workers.map(
				(worker: { id: number }) => worker.id,
			);
		expect(await workers()).toEqual([active.runtimeConversationId]);
		const versions = async (version: number) =>
			(await (await call(`/api/diagnostics/workers?objectVersion=${version}`)).json()).pool.workers[0].sample;
		expect(await versions(1)).not.toHaveProperty("node");
		expect(await versions(2)).toMatchObject({ node: process.version, heapTotal: expect.any(Number) });
		for (let index = 0; index < 4; index++) expect((await call(endpoint)).status).toBe(200);
		expect(await workers()).toEqual([active.runtimeConversationId]);
		expect(await workers()).not.toContain(idle.runtimeConversationId);
		await live.runtime.decideApproval(approval.id, "deny");
		await expect.poll(async () => (await (await call(endpoint)).json()).tasks, { timeout: 10000 }).toEqual([]);
	},
);

it("warns on a repeating chat workflow and clears the warning when its checkpoint advances", async () => {
	const reached = Promise.withResolvers<void>();
	const resume = Promise.withResolvers<void>();
	const advanced = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	const task = defineCheckpointTask<null, { phase: "private-phase"; count: number }, null>({
		name: "private-task",
		initial: () => ({ phase: "private-phase", count: 0 }),
		phases: {
			async "private-phase"({ checkpoint, stepIndex }) {
				if (stepIndex === 4) {
					reached.resolve();
					await resume.promise;
					return { status: "running", checkpoint: { ...checkpoint, count: 1 } };
				}
				if (stepIndex === 5) {
					advanced.resolve();
					await finish.promise;
					return { status: "completed", result: null };
				}
				return { status: "running", checkpoint };
			},
		},
	});
	const tool = defineTool({
		name: "inspection_work",
		description: "Run a checkpoint task",
		parameters: Type.Object({}),
		replay: "safe",
		async execute(_args, api) {
			if (!api.runWorkflow) throw new Error("Missing workflow launcher");
			await api.runWorkflow("inspect", { workflow: task.name, input: null });
			return { output: [{ type: "text", text: "Done." }] };
		},
	});
	const { live, call, faux } = await start({
		extensions: [
			defineExtension({
				name: "inspection",
				tools: [tool],
				workflows: [task.workflow],
				activities: task.activities,
			}),
		],
	});
	const inspect = async () => readSchema(PendingWorkSchema, await (await call(endpoint)).json());
	await live.db.updateAgent("agent-tome", { enabledTools: ["inspection_work"] });
	const chat = await live.runtime.createChannel({ agentId: "agent-tome", approvalMode: "auto_approve" });
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("inspection_work", {})], { stopReason: "toolUse" }),
		fauxAssistantMessage("Finished."),
	]);
	try {
		await live.runtime.sendMessage(chat.id, { content: "private-request" });
		await reached.promise;
		const report = await inspect();
		expect(JSON.stringify(report)).not.toMatch(/private-|__phase|inspection_work/);
		expect(report.tasks.filter((task) => task.checkpointWarning)).toMatchObject([
			{ channelId: chat.id, status: "running", waits: [], checkpointWarning: { firstStep: 0, lastStep: 3 } },
		]);
		resume.resolve();
		await advanced.promise;
		const next = await inspect();
		expect(next.tasks.length).toBeGreaterThan(0);
		expect(next.tasks.some((task) => task.checkpointWarning)).toBe(false);
	} finally {
		resume.resolve();
		finish.resolve();
	}
	await expect.poll(async () => (await inspect()).tasks).toEqual([]);
});
