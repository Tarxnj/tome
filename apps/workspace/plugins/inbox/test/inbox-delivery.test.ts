import { createServer } from "node:http";
import { createHmac } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fauxAssistantMessage, fauxProvider, fauxToolCall } from "@tome/ai";
import { expect, it, onTestFinished, vi } from "vitest";
import { startServer, waitFor, cleanups } from "../../../test/host/fixtures/test-server.js";
import { createTomeServer } from "../../../src/http/http-server.js";
import { createTestHost } from "../../../src/extensions/testing.js";

function post(body: object) {
	return { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } };
}
const agentId = "agent-tome";
type Item = { id: string; status: string; result: string | null; dueAt: number; attempts: number };

it("admits concurrent retries once, returns the right answer and rejects conflicting IDs", async () => {
	const { server, faux, api } = await startServer();
	const chat = await server.runtime.createChannel({ agentId });
	const path = `/api/channels/${chat.id}/inbox`;
	const body = { id: "receipt-7", content: "Check receipt 7" };
	let received = "";
	faux.setResponses([
		(ctx) => {
			received = JSON.stringify(ctx.messages.filter((m) => m.role === "user"));
			return fauxAssistantMessage("Checked");
		},
		fauxAssistantMessage("Later"),
	]);
	expect((await fetch(server.url + path, post(body))).status).toBe(401);
	const responses = await Promise.all([api(path, post(body)), api(path, post(body))]);
	expect(responses.map((r) => r.status)).toEqual([202, 202]);
	expect((await api(path, post({ ...body, content: "different" }))).status).toBe(409);
	expect((await api(path, post({ id: "other", content: "Another receipt" }))).status).toBe(202);
	await expect.poll(async () => (await api<Item>(`${path}/other`)).data?.result, { timeout: 8000 }).toBe("Later");
	expect((await api<Item>(`${path}/receipt-7`)).data).toMatchObject({ status: "done", result: "Checked" });
	expect((await api(path, post(body))).status).toBe(202);
	const detail = await server.runtime.getChannelDetail(chat.id);
	expect(detail?.messages.filter((m) => m.role === "user").map((m) => m.content)).toEqual([
		body.content,
		"Another receipt",
	]);
	expect(received).toContain("[Automation]");
	expect(received).toContain(body.content);
	expect((await api<Item[]>(path)).data).toHaveLength(2);
});

it("keeps timers and retries scoped to owner chats and stops future runs", async () => {
	const { api, server, faux } = await startServer();
	const chat = await server.runtime.createChannel({ agentId });
	const child = await server.runtime.createChannel({ agentId, startedBy: "subagent", parentChannelId: chat.id });
	const path = `/api/channels/${chat.id}/inbox`;
	const body = { id: "morning", content: "Brief me", at: Date.now() - 3600000, everyMinutes: 5 };
	expect((await api(path.replace(chat.id, child.id), post(body))).status).toBe(404);
	for (const invalid of [
		{ id: "" },
		{ id: "bad/id" },
		{ content: "  " },
		{ at: -1 },
		{ everyMinutes: 0 },
		{ url: "http://example.com" },
	])
		expect((await api(path, post({ ...body, ...invalid }))).status).toBe(400);
	expect((await api(path, post({ ...body, deliver: true }))).status).toBe(409);
	faux.setResponses([fauxAssistantMessage("Briefing")]);
	expect((await api(path, post(body))).status).toBe(202);
	const next = await waitFor(async () => {
		const r = await api<Item>(`${path}/morning`);
		return r.data?.result === "Briefing" ? r.data : undefined;
	});
	expect(next.status).toBe("queued");
	expect(next.dueAt).toBeGreaterThan(Date.now());
	expect((next.dueAt - body.at) % 300000).toBe(0);
	expect((await api(`${path}/morning/cancel`, post({}))).status).toBe(200);
	expect((await api<Item>(`${path}/morning`)).data.status).toBe("cancelled");
	expect((await api(`${path}/morning/retry`, post({}))).status).toBe(409);
	await server.runtime.deleteChannel(chat.id);
	expect((await api(`${path}/morning`)).status).toBe(404);
});

it("allows removing the whole service", async () => {
	const { host, request, dispose } = await createTestHost({ disabledApps: ["inbox"] });
	onTestFinished(dispose);
	const chat = await host.runtime.createChannel({ agentId });
	expect((await request(`/api/channels/${chat.id}/inbox`)).status).toBe(404);
});

it("pages the inbox in request order across identical start times and new submissions", async () => {
	const { server, api } = await startServer();
	const chat = await server.runtime.createChannel({ agentId });
	const path = `/api/channels/${chat.id}/inbox`;
	const task = { content: "Check", at: Date.now() + 3600000, everyMinutes: 60 };
	for (let i = 1; i <= 101; i++) {
		expect((await api(path, post({ ...task, id: `job${i}` }))).status).toBe(202);
	}
	type Page = { jobs: Pick<Item, "id" | "status">[]; next: string | null };
	const first = (await api<Page["jobs"]>(path)).data;
	expect(first.map((job) => job.id)).toEqual(Array.from({ length: 100 }, (_, i) => `job${101 - i}`));
	expect(first[0]).not.toHaveProperty("result");
	const page = (await api<Page>(`${path}?cursor=`)).data;
	expect(page.jobs).toEqual(first);
	expect(page.next).toBeTypeOf("string");
	expect((await api(path, post({ ...task, id: "new" }))).status).toBe(202);
	const next = `${path}?cursor=${encodeURIComponent(String(page.next))}`;
	expect((await api<Page>(next)).data.jobs.map((job) => job.id)).toEqual(["job1"]);
	expect((await api(`${path}/job2/cancel`, post({}))).status).toBe(200);
	const last = (await api<Page>(next)).data;
	expect(last.jobs.map((job) => [job.id, job.status])).toEqual([
		["job1", "queued"],
		["job2", "cancelled"],
	]);
	expect(last.next).toBeNull();
	for (const malformed of ["invalid", "2:100", "1:9007199254740992"])
		expect((await api(`${path}?cursor=${malformed}`)).status).toBe(400);
});

it("reopens a timer and retries a lost acknowledgement without rerunning the model", async () => {
	const { server, dataDir, api } = await startServer();
	const channel = (await server.runtime.createChannel({ agentId })).id;
	const path = `/api/channels/${channel}/inbox`;
	const secret = "a".repeat(48);
	const received = new Map<string, string>();
	const attempts: string[] = [];
	let ready = false;
	const receiver = createServer(async (req, res) => {
		let body = "";
		for await (const piece of req) body += piece;
		const key = String(req.headers["idempotency-key"]);
		if (createHmac("sha256", secret).update(body).digest("hex") !== req.headers["x-tome-signature"]) {
			res.writeHead(403).end();
			return;
		}
		received.set(key, body);
		attempts.push(key);
		if (!ready) req.socket.destroy();
		else res.writeHead(204).end();
	});
	await new Promise<void>((resolve) => receiver.listen(0, "127.0.0.1", resolve));
	cleanups.push(async () => {
		receiver.closeAllConnections();
		receiver.close();
	});
	const address = receiver.address();
	if (!address || typeof address === "string") throw new Error("No port");
	const file = join(dataDir, "destinations.json");
	await writeFile(file, JSON.stringify([{ channel, url: `http://127.0.0.1:${address.port}`, secret }]), {
		mode: 0o600,
	});
	vi.stubEnv("TOME_OUTBOX_FILE", file);
	onTestFinished(() => {
		vi.unstubAllEnvs();
	});
	const reopen = async () => {
		const host = await createTomeServer({ port: 0, dataDir, webDistDir: null });
		cleanups.push(() => host.close());
		const faux = fauxProvider({ provider: "faux-a2a", models: [{ id: "faux-1", name: "Faux 1", reasoning: false }] });
		faux.setResponses([fauxAssistantMessage("One result")]);
		host.auth.models.setProvider(faux.provider);
		return {
			host,
			request: (suffix: string, init?: RequestInit) =>
				fetch(host.url + path + suffix, { ...init, headers: { "x-tome-token": host.token } }),
		};
	};
	expect((await api(path)).status).toBe(200);
	await server.close();
	const a = await reopen();
	expect(
		(await a.request("", post({ id: "delivery", content: "Do it", deliver: true, at: Date.now() + 350 }))).status,
	).toBe(202);
	await a.host.close();
	const b = await reopen();
	await waitFor(async () => attempts.length || undefined);
	await b.host.close();
	ready = true;
	const c = await reopen();
	await expect.poll(async () => (await (await c.request("/delivery")).json()).status, { timeout: 10000 }).toBe("sent");
	expect(attempts.length).toBeGreaterThanOrEqual(2);
	expect(received.size).toBe(1);
	expect(JSON.parse([...received.values()][0] ?? "")).toMatchObject({ id: "delivery", channel, result: "One result" });
	expect((await c.host.runtime.getChannelDetail(channel))?.messages.filter((m) => m.role === "user")).toHaveLength(1);
});

it("recovers a lost admission receipt without replacing the answer or duplicating work", async () => {
	const { server, api, faux } = await startServer();
	const chat = await server.runtime.createChannel({ agentId });
	const path = `/api/channels/${chat.id}/inbox`;
	faux.setResponses([fauxAssistantMessage("Answer saved")]);
	const commit = server.runtime.submitEvent.bind(server.runtime);
	vi.spyOn(server.runtime, "submitEvent").mockImplementationOnce(async (...args) => {
		await commit(...args);
		await waitFor(async () => !(await server.runtime.isChannelRunning(chat.id)) || undefined);
		await server.db.updateAgent(agentId, { paused: true });
		throw new Error("Lost receipt");
	});
	await api(path, post({ id: "event", content: "Question" }));
	await expect.poll(async () => (await api<Item>(`${path}/event`)).data.status, { timeout: 10000 }).toBe("done");
	expect((await server.runtime.getChannelDetail(chat.id))?.messages.map((m) => m.content)).toEqual([
		"Question",
		"Answer saved",
	]);
	expect((await server.db.getChannel(chat.id))?.lastMessage).toBe("Answer saved");
});

it("waits for the regular approval decision and still handles another chat", async () => {
	const { server, api, faux } = await startServer();
	const chat = await server.runtime.createChannel({ agentId, approvalMode: "ask_always" });
	const second = await server.runtime.createChannel({ agentId });
	const path = `/api/channels/${chat.id}/inbox`;
	const other = `/api/channels/${second.id}/inbox`;
	faux.setResponses([
		fauxAssistantMessage([fauxToolCall("write", { path: "saved.txt", content: "text" }, { id: "needs-approval" })], {
			stopReason: "toolUse",
		}),
		fauxAssistantMessage("Other"),
		fauxAssistantMessage("Declined"),
	]);
	await api(path, post({ id: "needs", content: "Save something" }));
	const approval = await waitFor(
		async () => (await server.db.approvals.list({ channelId: chat.id, status: "pending" }))[0],
	);
	await api(other, post({ id: "free", content: "Summary" }));
	await expect.poll(async () => (await api<Item>(`${other}/free`)).data.result, { timeout: 8000 }).toBe("Other");
	expect((await api<Item>(`${path}/needs`)).data.status).toBe("running");
	expect((await api(`/api/approvals/${approval.id}/decide`, post({ decision: "deny" }))).status).toBe(200);
	await expect.poll(async () => (await api<Item>(`${path}/needs`)).data.result, { timeout: 8000 }).toBe("Declined");
});
