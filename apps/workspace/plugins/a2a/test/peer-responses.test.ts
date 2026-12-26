import { afterEach, expect, it, vi } from "vitest";
import * as security from "../../../src/security.js";
import { startServer } from "../../../test/host/fixtures/test-server.js";
import { MAX_A2A_HOP_DEPTH } from "../server/tasks.js";

const origin = "https://studio.example";
const rpc = `${origin}/rpc`;
afterEach(() => vi.restoreAllMocks());

async function connection(handler: (method: string, id: string) => unknown, endpoint = rpc) {
	const {
		server: { a2a, db },
	} = await startServer();
	const checked = vi.spyOn(security, "assertPublicHttpUrl").mockImplementation(async (raw) => new URL(raw));
	const request = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		if (init?.method !== "POST") return Response.json({ url: endpoint });
		expect(input).toBe(rpc);
		const { method, id } = JSON.parse(String(init.body));
		const payload = handler(method, id);
		return payload instanceof Response ? payload : Response.json(payload);
	});
	const peer = await a2a.addPeer({ name: "Studio", url: origin });
	return { a2a, db, peer, request, checked };
}

it("keeps a task status separate from actual text, even when a reply repeats the status", async () => {
	const taskId = "check-in";
	let reply = "";
	const { a2a, peer } = await connection((_method, id) => ({
		jsonrpc: "2.0",
		id,
		result: { id: taskId, status: { state: "working", message: { parts: [{ text: reply }] } } },
	}));
	const task = await a2a.remoteTask(peer.id, { action: "status", taskId }, AbortSignal.timeout(3000));
	expect(task).toMatchObject({ taskId, state: "working", output: "" });
	reply = "Task state: working";
	await expect(
		a2a.remoteTask(peer.id, { action: "status", taskId }, AbortSignal.timeout(3000)),
	).resolves.toMatchObject({ state: "working", output: reply });
});

it.each(["reply", "poll"])(
	"rejects an older peer's unrelated %s instead of returning another chat's output",
	async (mode) => {
		const { a2a, peer } = await connection((method, id) => ({
			jsonrpc: "2.0",
			id: mode === "reply" ? "different" : id,
			result: {
				id: method === "tasks/get" ? "different" : "selected",
				status: { state: mode === "poll" && method === "tasks/send" ? "working" : "completed" },
				artifacts: [{ parts: [{ text: "Wrong task" }] }],
			},
		}));
		await expect(a2a.callPeer(peer.id, "Check the first draft")).rejects.toThrow(/Invalid A2A/);
	},
);

it.each(["https://[", "https://other.example/tasks", "https://owner:fixture@studio.example/rpc"])(
	"keeps an unsupported card endpoint unavailable after discovery: %s",
	async (endpoint) => {
		const { a2a, peer, request } = await connection(() => {
			throw new Error("Unexpected task");
		}, endpoint);
		expect(peer).toMatchObject({ status: "error", lastError: expect.stringContaining("same-origin") });
		await expect(a2a.callPeer(peer.id, "Check")).rejects.toThrow(/Refresh/);
		expect(request.mock.calls.every(([, init]) => init?.method !== "POST")).toBe(true);
	},
);

it("reports downstream errors and requires confirmation of the exact conversation copy", async () => {
	let next: unknown;
	const { a2a, peer, checked } = await connection((method, id) => {
		if (next instanceof Response) return next;
		if (method === "tome/threads/targets") return { jsonrpc: "2.0", id, result: { targets: ["owner"] } };
		return { jsonrpc: "2.0", id, ...(next && typeof next === "object" ? next : {}) };
	});
	await expect(a2a.addPeer({ url: "file:///dev/null", name: "Local" })).rejects.toThrow(/http:/);
	await expect(a2a.callPeer("Other", "No")).rejects.toThrow(/No enabled/);
	await expect(a2a.callPeer(peer.id, "Too deep", undefined, MAX_A2A_HOP_DEPTH)).rejects.toThrow(/depth/);
	for (const [response, message] of [
		[new Response("Unavailable", { status: 503 }), /HTTP 503/],
		[{ error: { code: 7, message: "Busy" } }, /Busy/],
		[{ error: { code: 7 } }, /request failed/],
		[{ result: {} }, /Invalid A2A task/],
		[
			{ result: { id: "first", status: { state: "failed", message: { parts: [{ text: "Build failed" }] } } } },
			/Build failed/,
		],
		[{ result: { id: "first", status: { state: "rejected" } } }, /rejected/],
	] as const) {
		next = response;
		await expect(a2a.callPeer(peer.id, "Check")).rejects.toThrow(message);
		if (response instanceof Response) expect(response.bodyUsed).toBe(true);
	}
	expect(checked).toHaveBeenCalledWith(`${origin}/.well-known/agent-card.json`, { bypassCache: true });
	expect(checked).toHaveBeenCalledWith(rpc, { bypassCache: true });
	const digest = "a".repeat(64);
	next = { result: { id: "copy", digest: "b".repeat(64) } };
	await expect(
		a2a.remoteTask(peer.id, { action: "copy", channelId: "source", digest }, AbortSignal.timeout(3000), {
			text: "hello",
			digest,
			readOnly: true,
		}),
	).rejects.toThrow(/did not confirm/);
});

it("requires a connected peer for agent calls as well as interactive tasks", async () => {
	const { a2a, db, peer, request } = await connection(() => {
		throw new Error("Unexpected remote action");
	});
	await db.updateA2aPeer(peer.id, { status: "disconnected" });
	await expect(a2a.callPeer(peer.id, "Remote request")).rejects.toThrow(/Refresh/);
	expect(request.mock.calls.every(([, init]) => init?.method !== "POST")).toBe(true);
});

it("pins a chat copy to the single available recipient and rejects malformed target IDs", async () => {
	const digest = "c".repeat(64);
	let targets: unknown[] = ["reviewer"];
	const { a2a, peer, request } = await connection((method, id) => ({
		jsonrpc: "2.0",
		id,
		result: method === "tome/threads/targets" ? { targets } : { id: "copied", digest },
	}));
	const copy = () =>
		a2a.remoteTask(peer.id, { action: "copy", channelId: "local", digest }, AbortSignal.timeout(3000), {
			text: "Reviewed history",
			digest,
			readOnly: true,
		});
	await copy();
	expect(JSON.parse(String(request.mock.calls.at(-1)?.[1]?.body))).toMatchObject({
		method: "tome/threads/copy",
		params: { agentId: "reviewer" },
	});
	targets = [null];
	await expect(copy()).rejects.toThrow(/receiving agent/);
	expect(JSON.parse(String(request.mock.calls.at(-1)?.[1]?.body)).method).toBe("tome/threads/targets");
});

it("releases unsuccessful discovery responses before trying an alternate card", async () => {
	const { a2a, request } = await connection(() => {});
	const first = new Response("missing", { status: 404 });
	request.mockResolvedValueOnce(first);
	await expect(a2a.addPeer({ url: origin, name: "Other" })).resolves.toMatchObject({ status: "connected" });
	expect(first.bodyUsed).toBe(true);
});
