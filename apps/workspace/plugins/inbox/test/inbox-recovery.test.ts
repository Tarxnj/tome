import { join } from "node:path";
import { writeFile } from "node:fs/promises";
import { fauxAssistantMessage } from "@tome/ai";
import { afterEach, expect, it, vi } from "vitest";
import { createTomeServer } from "../../../src/http/http-server.js";
import { startServer } from "../../../test/host/fixtures/test-server.js";
import { deliver, destinations } from "../server/delivery.js";
import * as worker from "../server/inbox-worker.js";

afterEach(() => {
	vi.restoreAllMocks();
});
async function fixture() {
	const start = vi.spyOn(worker, "startInboxWorker");
	const { server, api, faux, dataDir } = await startServer();
	const { db, runtime } = server;
	const { id } = await runtime.createChannel({ agentId: "agent-tome" });
	const path = `/api/channels/${id}/inbox`;
	const post = (suffix = "", body: object = {}) =>
		api(`${path}${suffix}`, { method: "POST", body: JSON.stringify(body) });
	const current = async () =>
		(
			await api<{ status: string; result: string | null; attempts: number; dueAt: number; checkAt: number | null }>(
				`${path}/work`,
			)
		).data;
	const service = start.mock.results[0];
	if (service?.type !== "return") throw Error("Missing inbox");
	return { id, path, db, runtime, server, dataDir, api, faux, post, current, worker: service.value };
}

it("keeps overdue work queued through an agent pause and coalesces missed repeats on resume", async () => {
	const { db, runtime, id, post, current, faux } = await fixture();
	const agent = "agent-tome";
	await db.updateAgent(agent, { paused: true });
	const at = Date.now() - 3600000;
	await post("", { id: "work", content: "Review", at, everyMinutes: 5 });
	await expect.poll(async () => (await current()).checkAt).toBeGreaterThan(at);
	expect(await current()).toMatchObject({ status: "queued", attempts: 0 });
	await post("", { id: "extra", content: "Skip", at });
	expect((await post("/extra/cancel")).status).toBe(200);
	faux.setResponses([fauxAssistantMessage("Done")]);
	await db.updateAgent(agent, { paused: false });
	await expect.poll(current, { timeout: 8000 }).toMatchObject({ status: "queued", result: "Done", attempts: 0 });
	const { dueAt } = await current();
	expect(dueAt).toBeGreaterThan(Date.now());
	expect((dueAt - at) % 300000).toBe(0);
	expect((await runtime.getChannelDetail(id))?.messages.map((m) => m.content)).toEqual(["Review", "Done"]);
});

it("keeps scheduled work cancellable if the chat moves before its due time", async () => {
	const { id, db, worker, post, current } = await fixture();
	await post("", { id: "work", content: "Check", at: Date.now() + 60000 });
	await db.sqlite.run("INSERT INTO tome_app_moves(channel,machine,digest) VALUES(?,?,?)", id, "Studio", "abc");
	await db.sqlite.run("UPDATE tome_app_inbox SET checkAt=0,dueAt=0 WHERE id='work'");
	worker.wake();
	await expect.poll(async () => (await current()).checkAt).toBeGreaterThan(0);
	expect(await current()).toMatchObject({ status: "queued", attempts: 0 });
	expect((await post("/work/cancel")).status).toBe(200);
});

it("allows cancellation after a pause interrupts admission before the request was committed", async () => {
	const { db, runtime, post, current } = await fixture();
	const submit = runtime.submitEvent.bind(runtime);
	const attempt = vi.spyOn(runtime, "submitEvent").mockImplementationOnce(async (...args) => {
		await db.updateAgent("agent-tome", { paused: true });
		return submit(...args);
	});
	await post("", { id: "work", content: "Check" });
	await expect.poll(() => attempt.mock.calls.length).toBe(1);
	await expect.poll(current, { timeout: 3000 }).toMatchObject({ status: "queued", attempts: 0 });
	expect((await post("/work/cancel")).status).toBe(200);
});

it("leaves a queued task for the next host when shutdown interrupts the availability check", async () => {
	const { runtime, server, dataDir, worker, id, post, current, faux } = await fixture();
	const checking = Promise.withResolvers<void>();
	const ready = Promise.withResolvers<void>();
	vi.spyOn(runtime, "isChannelRunning").mockImplementationOnce(async () => {
		checking.resolve();
		await ready.promise;
		return false;
	});
	const admit = vi.spyOn(runtime, "submitEvent");
	faux.setResponses([fauxAssistantMessage("Ready")]);
	await post("", { id: "work", content: "Resume" });
	await checking.promise;
	const stopped = worker.close();
	ready.resolve();
	await stopped;
	expect(admit).not.toHaveBeenCalled();
	expect(await current()).toMatchObject({ status: "queued", attempts: 0 });
	await server.close();
	const next = await createTomeServer({ dataDir, webDistDir: null, port: 0 });
	try {
		next.auth.models.setProvider(faux.provider);
		await expect
			.poll(async () => (await next.runtime.getChannelDetail(id))?.messages.map((m) => m.content), {
				timeout: 8000,
			})
			.toEqual(["Resume", "Ready"]);
	} finally {
		await next.close();
	}
});

it("stops before admission if the queued task is cancelled during a busy check", async () => {
	const { runtime, post, current } = await fixture();
	const admit = vi.spyOn(runtime, "submitEvent");
	vi.spyOn(runtime, "isChannelRunning").mockImplementationOnce(async () => {
		await post("/work/cancel");
		return false;
	});
	expect((await post("", { id: "work", content: "Check" })).status).toBe(202);
	await expect.poll(async () => (await current()).status).toBe("cancelled");
	expect(admit).not.toHaveBeenCalled();
});

it.each(["retry", "cancel"])("supports %s after a queued handoff exhausts its retries", async (action) => {
	const { runtime, db, post, current, faux, worker } = await fixture();
	const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	await post("", { id: "work", content: "Check", at: Date.now() + 60000 });
	vi.spyOn(runtime, "isChannelRunning").mockRejectedValueOnce(new Error("Channel busy"));
	await db.sqlite.run("UPDATE tome_app_inbox SET attempts=7,checkAt=0,dueAt=0 WHERE id='work'");
	worker.wake();
	await expect.poll(async () => (await current()).attempts).toBe(8);
	expect((await current()).checkAt).toBeNull();
	expect(warn).toHaveBeenCalledWith(expect.stringContaining("Inbox retries paused"));
	faux.setResponses([fauxAssistantMessage("Recovered")]);
	expect((await post(`/work/${action}`)).status).toBe(200);
	await expect
		.poll(current, { timeout: 3000 })
		.toMatchObject({ status: action === "retry" ? "done" : "cancelled", attempts: 0, checkAt: null });
});

it("recovers a database polling failure on wake and refuses new work after moving a conversation", async () => {
	const { db, worker, id, path, api, post, current, faux } = await fixture();
	const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	await post("", { id: "work", content: "Check", at: Date.now() + 60000 });
	// Limit the failure to inbox reads. Other services share this connection.
	await db.sqlite.exec("ALTER TABLE tome_app_inbox RENAME TO unavailable_inbox");
	worker.wake();
	await expect.poll(() => warn.mock.calls.flat().join(" ")).toContain("Could not read the inbox");
	expect(faux.state.callCount).toBe(0);

	await db.sqlite.exec("ALTER TABLE unavailable_inbox RENAME TO tome_app_inbox");
	await db.sqlite.run("UPDATE tome_app_inbox SET checkAt=0 WHERE id='work'");
	faux.setResponses([fauxAssistantMessage("Ready")]);
	worker.wake();
	// Allow multiple 500 ms settlement checks, but finish before the five-second automatic retry.
	await expect.poll(current, { timeout: 3000 }).toMatchObject({ status: "done", result: "Ready", attempts: 0 });
	expect(faux.state.callCount).toBe(1);
	expect((await api(path, { method: "DELETE" })).status).toBe(404);
	await db.sqlite.run("INSERT INTO tome_app_moves(channel,machine,digest) VALUES(?,?,?)", id, "Studio", "abc");
	expect((await post("", { id: "second", content: "No" })).status).toBe(409);
});

it("never finishes a recurring job with a partial provider response", async () => {
	const { faux, post, current } = await fixture();
	faux.setResponses([fauxAssistantMessage("Incomplete", { stopReason: "error", errorMessage: "Stopped" })]);
	await post("", { id: "work", content: "Check", everyMinutes: 60 });
	await expect.poll(async () => (await current()).result, { timeout: 5000 }).not.toBeNull();
	expect(await current()).toMatchObject({ status: "failed", checkAt: null });
	expect((await current()).result).not.toContain("Incomplete");
});

it("requires private delivery configuration and one destination per channel", async () => {
	const { dataDir } = await startServer();
	expect(() => destinations("relative.json")).toThrow("absolute path");
	const file = join(dataDir, "destinations.json");
	const item = { channel: "one", url: "https://example.test", secret: "x".repeat(32) };
	await writeFile(file, JSON.stringify([item, item]), { mode: 0o600 });
	expect(() => destinations(file)).toThrow("one HTTPS");
});

it("stops delivery when the answer entry cannot be recovered", async () => {
	const { runtime, faux, post, current } = await fixture();
	const get = runtime.store.getSubmission.bind(runtime.store);
	vi.spyOn(runtime.store, "getSubmission").mockImplementation(async (...args) => {
		const record = await get(...args);
		if (record?.requestId?.startsWith("inbox:") && record.settlement?.status === "done")
			return { ...record, settlement: { status: "done" as const } };
		return record;
	});
	faux.setResponses([fauxAssistantMessage("A complete answer")]);
	await post("", { id: "work", content: "Check" });
	await expect.poll(async () => (await current()).result, { timeout: 5000 }).not.toBeNull();
	expect(await current()).toMatchObject({ status: "failed", result: "No assistant response.", checkAt: null });
});

it.each([200, 503])("keeps the delivery decision from HTTP %i if discarding the reply fails", async (status) => {
	const cancel = vi.fn(async () => {
		throw new Error("Stream closed while draining");
	});
	vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(new ReadableStream({ cancel }), { status }));
	const targets = new Map([["notes", { url: "https://listener.invalid/inbox", secret: "local", fingerprint: "one" }]]);
	const result = deliver(
		targets,
		{ id: "event", channel: "notes", key: "delivery", result: "Answer", target: "one" },
		new AbortController().signal,
	);
	if (status === 200) await expect(result).resolves.toBeUndefined();
	else await expect(result).rejects.toThrow("Delivery not acknowledged");
	expect(cancel).toHaveBeenCalledOnce();
});
