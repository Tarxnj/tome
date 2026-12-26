import { afterEach, expect, it, vi } from "vitest";
import {
	mcpProgressWriter,
	createInMemoryMcpPair,
	McpClient,
	MCP_STATELESS_VERSION,
	type McpProgress,
	type JsonRpcId,
} from "../src/client-entry.ts";

afterEach(() => {
	vi.useRealTimers();
});

async function open(stateless = false) {
	const [transport, server] = createInMemoryMcpPair();
	const errors: unknown[] = [];
	const client = new McpClient({
		transport,
		...(stateless && { protocol: "stateless" }),
		onError: (error) => errors.push(error),
	});
	const requests = new Map<string, { id: JsonRpcId; token: unknown }>();
	const cancellations: unknown[] = [];
	server.onmessage = (message) => {
		if (message.method === "notifications/cancelled") cancellations.push(message.params?.requestId);
		if (message.id === undefined || !message.method) return;
		const { id, method, params } = message;
		if (method === "tools/call") {
			const meta = params?._meta;
			requests.set(String(params?.name), {
				id,
				token: typeof meta === "object" && meta && "progressToken" in meta ? meta.progressToken : undefined,
			});
			return;
		}
		const serverInfo = { name: "Lab", version: "1" };
		const capabilities = { tools: {} };
		const result = stateless
			? { capabilities, serverInfo, supportedVersions: [MCP_STATELESS_VERSION] }
			: { capabilities, serverInfo, protocolVersion: "2025-03-26" };
		void server.send({ jsonrpc: "2.0", id, result });
	};
	await client.connect();
	const report = (name: string, data: Record<string, unknown>) =>
		server.send({
			jsonrpc: "2.0",
			method: "notifications/progress",
			params: { progressToken: requests.get(name)?.token, ...data },
		});
	const finish = (name: string) => {
		const request = requests.get(name);
		if (!request) throw new Error("Missing request");
		return server.send({ jsonrpc: "2.0", id: request.id, result: { content: [{ type: "text", text: "Done" }] } });
	};
	return { client, requests, report, finish, cancellations, errors };
}

it.each([false, true])("tracks concurrent progress by live request, including stateless=%s", async (stateless) => {
	const { client, requests, report, finish, errors } = await open(stateless);
	const reports: McpProgress[] = [];
	const observer = vi.fn(() => {
		throw new Error("display lost");
	});
	try {
		const call = client.callTool(
			"import",
			{},
			{
				onProgress: (event) => {
					reports.push(event);
				},
			},
		);
		const other = client.callTool("export", {}, { onProgress: observer });
		await Promise.resolve();
		const first = requests.get("import")?.token;
		const second = requests.get("export")?.token;
		expect(first).toBeDefined();
		expect(second).toBeDefined();
		expect(first).not.toBe(second);
		await report("import", { progress: 0, total: 10, message: "starting", extra: true });
		await report("export", { progress: 0.25 });
		for (const fields of [
			{ progress: 1, progressToken: "another" },
			{ progress: -1 },
			{ progress: 0 },
			{ progress: 1, message: false },
			{ progress: 1, total: -1 },
			{ progress: null },
			{ progress: Number.NaN },
		])
			await report("import", fields);
		await report("import", { progress: 4.75 });
		await report("import", { progress: 3 });
		await finish("import");
		await report("import", { progress: 9 });
		await finish("export");
		await Promise.all([call, other]);
		expect(reports).toEqual([{ progress: 0, total: 10, message: "starting" }, { progress: 4.75 }]);
		expect(observer).toHaveBeenCalledOnce();
		expect(errors).toMatchObject([{ message: "display lost" }]);
	} finally {
		await client.close();
	}
});

it("renews only an idle limit on advancing progress, without extending the hard deadline", async () => {
	const { client, report, cancellations } = await open();
	vi.useFakeTimers();
	try {
		const moving = expect(client.callTool("send", {}, { timeoutMs: 100, idleTimeoutMs: 40 })).rejects.toMatchObject({
			code: -32001,
			message: expect.stringContaining("100ms"),
		});
		const stuck = expect(client.callTool("check", {}, { timeoutMs: 100, idleTimeoutMs: 40 })).rejects.toMatchObject({
			code: -32001,
			message: expect.stringContaining("40ms"),
		});
		await vi.advanceTimersByTimeAsync(30);
		await report("send", { progress: 1 });
		await report("check", { progress: 1 });
		await vi.advanceTimersByTimeAsync(30);
		await report("send", { progress: 2 });
		await report("check", { progress: 1 });
		await vi.advanceTimersByTimeAsync(10);
		await stuck;
		expect(cancellations).toHaveLength(1);
		await vi.advanceTimersByTimeAsync(20);
		await report("send", { progress: 3 });
		await vi.advanceTimersByTimeAsync(10);
		await moving;
		expect(cancellations).toHaveLength(2);
		expect(vi.getTimerCount()).toBe(0);
	} finally {
		await client.close();
	}
});

it("does not request progress or set an idle timer by default", async () => {
	const { client, requests, finish } = await open();
	try {
		const promise = client.callTool("simple");
		await Promise.resolve();
		expect(requests.get("simple")?.token).toBeUndefined();
		await finish("simple");
		await promise;
		await expect(client.callTool("invalid", {}, { idleTimeoutMs: -1 })).rejects.toThrow(/timeout/);
		expect(requests.has("invalid")).toBe(false);
	} finally {
		await client.close();
	}
});

it("keeps progress text short, readable and separate from a completed result", () => {
	const lines: string[] = [];
	const record = mcpProgressWriter((line) => lines.push(line));
	const clock = vi.spyOn(performance, "now").mockReturnValue(0);
	try {
		record({ progress: 2 });
		record({ progress: 2.5, message: "duplicate update" });
		clock.mockReturnValue(120);
		record({ progress: 3, total: 8, message: `   Moving\nfile ${"a".repeat(600)}` });
		expect(lines[0]).toBe("2\n");
		expect(lines[1]).toMatch(/^3 \/ 8 · Moving file a+\n$/);
		expect(lines[1]?.length).toBeLessThan(532);
		expect(lines).toHaveLength(2);
	} finally {
		clock.mockRestore();
	}
});
