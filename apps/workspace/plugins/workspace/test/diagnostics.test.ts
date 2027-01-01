import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { it, expect, vi } from "vitest";
import { fauxToolCall, fauxAssistantMessage } from "@tome/ai";
import { useChatHost } from "../../../test/support/chat-host.js";

const { start, stop } = useChatHost();
const endpoint = "/api/diagnostics";

it("records timings only after opting in, keeps a private history on reopen and forgets on opt-out", async () => {
	const { live, call, faux } = await start();
	const file = join(live.db.dataDir, "diagnostics.sqlite");
	const set = (enabled: boolean) => call(endpoint, { method: "PATCH", body: JSON.stringify({ enabled }) });
	const get = async () => (await call(endpoint)).json();
	expect((await fetch(live.url + endpoint)).status).toBe(401);
	expect((await call(endpoint)).status).toBe(200);
	expect(await get()).toMatchObject({ enabled: false, entries: [] });
	expect((await call(endpoint, { method: "PATCH", body: '{"enabled":"yes"}' })).status).toBe(400);
	const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
	async function turn() {
		faux.setResponses([fauxAssistantMessage("private-answer-9")]);
		await live.runtime.sendMessage(chat.id, { content: "private-message-7" });
		await vi.waitFor(async () => expect(await live.runtime.isChannelRunning(chat.id)).toBe(false), { timeout: 4000 });
	}
	await turn();
	expect(existsSync(file)).toBe(false);
	expect((await set(true)).status).toBe(200);
	await turn();
	const report = await get();
	const traced = await (await call(`${endpoint}/traces`)).json();
	expect(traced).toHaveLength(1);
	expect(traced[0]).toMatchObject({
		failures: 0,
		trace: expect.stringMatching(/^[a-f0-9]{16}$/),
		steps: report.count,
	});
	const selected = `${endpoint}/traces?trace=${traced[0].trace}`;
	const spans = await (await call(selected)).json();
	const other = await live.runtime.createChannel({ agentId: "agent-tome" });
	const chats = (id: string) => `${endpoint}/traces?channelId=${id}`;
	expect(await (await call(chats(chat.id))).json()).toEqual(traced);
	expect(await (await call(chats(other.id))).json()).toEqual([]);
	expect(await (await call(`${selected}&channelId=${other.id}`)).json()).toEqual([]);
	expect(await (await call(`${selected}&channelId=${chat.id}`)).json()).toEqual(spans);
	expect((await call(chats("missing"))).status).toBe(404);
	const submit = spans.find((s: { activity: string }) => s.activity === "Submit");
	expect(submit?.span).toMatch(/^[a-f0-9]{16}$/);
	expect(spans.find((s: { activity: string }) => s.activity === "Model")?.parent).toBe(submit.span);
	expect((await call(`${endpoint}/traces?trace=invalid`)).status).toBe(400);
	expect(JSON.stringify(spans)).not.toMatch(/private-answer|private-message|chat-fixture/);
	expect(report.entries).toContainEqual(
		expect.objectContaining({ activity: "Model", outcome: "ok", run: expect.stringMatching(/^[a-f0-9]{16}$/) }),
	);
	expect(report.entries.map((item: { activity: string }) => item.activity)).not.toContain("Agent step");
	expect(readFileSync(file).toString()).not.toMatch(/private-answer-9|private-message-7|chat-fixture/);
	await stop();
	const next = await start();
	expect(await (await next.call(endpoint)).json()).toEqual(report);
	expect(await (await next.call(selected)).json()).toEqual(spans);
	expect(await (await next.call(chats(chat.id))).json()).toEqual(traced);
	expect(await (await next.call(endpoint, { method: "DELETE" })).json()).toMatchObject({ enabled: true, entries: [] });
	expect(await (await next.call(selected)).json()).toEqual([]);
	next.faux.setResponses([fauxAssistantMessage("After clear")]);
	await next.live.runtime.sendMessage(chat.id, { content: "More" });
	await expect.poll(() => next.live.runtime.isChannelRunning(chat.id)).toBe(false);
	expect((await (await next.call(endpoint)).json()).entries.length).toBeGreaterThan(0);
	expect(await (await next.call(endpoint, { method: "PATCH", body: '{"enabled":false}' })).json()).toMatchObject({
		enabled: false,
		entries: [],
	});
	await stop();
	const restarted = await start();
	expect(await (await restarted.call(endpoint)).json()).toMatchObject({ enabled: false, entries: [] });
});

it("keeps the agent available if diagnostic storage cannot open", async () => {
	const { live } = await start();
	const dir = live.db.dataDir;
	await stop();
	mkdirSync(join(dir, "diagnostics.sqlite"));
	const { live: app, call, faux } = await start();
	expect((await call(endpoint)).status).toBe(503);
	const chat = await app.runtime.createChannel({ agentId: "agent-tome" });
	faux.setResponses([fauxAssistantMessage("Still working")]);
	await app.runtime.sendMessage(chat.id, { content: "Respond" });
	await expect
		.poll(async () => (await app.runtime.getChannelDetail(chat.id))?.messages.at(-1)?.content)
		.toBe("Still working");
});
it("bounds timings by age and count, drops stale in-flight steps and preserves the original failure", async () => {
	const { live } = await start();
	const recorder = live.runtime.diagnostics;
	if (!recorder) throw new Error("Expected host diagnostics");
	recorder.setEnabled(true);
	const entry = {
		run: "0123456701234567",
		step: "0123456701234567",
		activity: "Tool",
		attempt: 1,
		elapsedMs: 10,
		at: Date.now(),
		outcome: "ok",
	} as const;
	recorder.record(recorder.epoch, { ...entry, at: entry.at - 86400001 });
	recorder.record(recorder.epoch, { ...entry, run: "sensitive" });
	expect(recorder.snapshot().count).toBe(0);
	recorder.record(recorder.epoch, { ...entry, at: Date.now() + 60_000 });
	const recorded = recorder.snapshot().entries;
	expect(recorded).toHaveLength(1);
	expect(recorded[0]?.at).toBeLessThanOrEqual(Date.now());
	expect(recorded[0]?.at).toBeGreaterThanOrEqual(entry.at);
	recorder.clear();
	for (let attempt = 1; attempt <= 1000; attempt++) recorder.record(recorder.epoch, { ...entry, attempt });
	expect(recorder.snapshot().count).toBe(1000);
	const options = {
		name: "tome.agent.step",
		attributes: { "run.id": "secret", "step.key": "secret", attempt: 3, activity: "tool.exec" },
	};
	const failure = new Error("sensitive");
	await expect(
		recorder.telemetry.startSpan(options, () => {
			throw failure;
		}),
	).rejects.toBe(failure);
	const report = recorder.snapshot();
	expect(report.count).toBe(1000);
	expect(report.entries).toHaveLength(50);
	expect(report.entries[0]).toMatchObject({ activity: "Tool", outcome: "error", attempt: 3 });
	expect(JSON.stringify(report)).not.toMatch(/sensitive|secret/);
	const epoch = recorder.epoch;
	await recorder.telemetry.startSpan(options, () => {
		recorder.clear();
	});
	recorder.record(epoch, entry);
	expect(recorder.snapshot().entries).toHaveLength(0);
	recorder.record(recorder.epoch, entry);
	recorder.setEnabled(false);
	recorder.setEnabled(true);
	expect(recorder.snapshot().entries).toHaveLength(0);
});
it("preserves one redacted trace when a parked approval resumes after the host reopens", async () => {
	const first = await start();
	const enabled = await first.call(endpoint, { method: "PATCH", body: JSON.stringify({ enabled: true }) });
	expect(enabled.status).toBe(200);
	const chat = await first.live.runtime.createChannel({ agentId: "agent-tome", approvalMode: "ask_always" });
	first.faux.setResponses([
		fauxAssistantMessage(
			[fauxToolCall("write", { path: "hidden-name.txt", content: "sensitive-content" }, { id: "ticket" })],
			{ stopReason: "toolUse" },
		),
	]);
	await first.live.runtime.sendMessage(chat.id, { content: "a secret request" });
	const item = await vi.waitFor(
		async () => {
			const [approval] = await first.live.db.approvals.list({ channelId: chat.id, status: "pending" });
			if (!approval) throw Error("Waiting for a pending approval");
			return approval;
		},
		{ timeout: 5000 },
	);
	const prior = await (await first.call(`${endpoint}/traces`)).json();
	expect(prior).toHaveLength(1);
	await stop();
	const next = await start();
	next.faux.setResponses([fauxAssistantMessage("private reply")]);
	await next.live.runtime.decideApproval(item.id, "allow_once");
	await expect.poll(() => next.live.runtime.isChannelRunning(chat.id), { timeout: 7000 }).toBe(false);
	const summary = await (await next.call(`${endpoint}/traces`)).json();
	expect(summary).toHaveLength(1);
	expect(summary[0].trace).toBe(prior[0].trace);
	expect(summary[0].steps).toBeGreaterThan(prior[0].steps);
	const spans = await (await next.call(`${endpoint}/traces?trace=${prior[0].trace}`)).json();
	expect(spans.filter((entry: { activity: string }) => entry.activity === "Submit")).toHaveLength(1);
	expect(spans.filter((entry: { activity: string }) => entry.activity === "Model")).toHaveLength(2);
	expect(JSON.stringify(spans)).not.toMatch(/ticket|hidden-name|sensitive-content|secret request|private reply/);
}, 15000);

it("reports live host resources without recording prompts, even when saved diagnostics are off", async () => {
	const { live, call } = await start();
	const path = "/api/diagnostics/workers";
	expect((await fetch(live.url + path)).status).toBe(401);
	const report = await (await call(path)).json();
	expect(report).toMatchObject({
		host: { pid: process.pid, heap: expect.any(Number), rss: expect.any(Number) },
		pool: null,
	});
	expect(report.host).not.toHaveProperty("heapTotal");
	const latest = await (await call(`${path}?objectVersion=2`)).json();
	expect(latest.host).toMatchObject({
		node: process.version,
		platform: process.platform,
		arch: process.arch,
		external: expect.any(Number),
		heapTotal: expect.any(Number),
	});
	expect((await call(`${path}?objectVersion=3`)).status).toBe(409);
	expect(JSON.stringify(latest)).not.toContain(live.db.dataDir);
	expect(JSON.stringify(latest)).not.toContain(live.token);
	const snapshot = await (await call(`${path}?live=`)).json();
	expect(snapshot).toMatchObject({ kind: "snapshot", value: { pool: null } });
	expect((await call(path, { method: "POST", body: "{}" })).status).toBe(405);
	expect(existsSync(join(live.db.dataDir, "diagnostics.sqlite"))).toBe(false);
});

it("shows an empty process pool when no conversation is running", async () => {
	const { call } = await start({ useLock: true, sessionWorkers: true });
	const report = await (await call("/api/diagnostics/workers")).json();
	expect(report.pool).toMatchObject({ capacity: 4, updating: false, workers: [] });
});
