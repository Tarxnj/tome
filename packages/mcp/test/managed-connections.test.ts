import { createRegistry } from "@tome/agent";
import { expect, test } from "vitest";
import { createInMemoryMcpPair, McpManager, type McpToolDefinition } from "../src/index.ts";

function catalog() {
	const [transport, server] = createInMemoryMcpPair();
	let unavailable = false;
	server.onmessage = (message) => {
		if (!("id" in message) || !("method" in message)) return;
		const { id, method } = message;
		if (id === undefined) return;
		if (method === "tools/list" && unavailable) {
			void server.send({ jsonrpc: "2.0", id, error: { code: -32001, message: "Catalog offline" } });
			return;
		}
		const result =
			method === "initialize"
				? {
						protocolVersion: "2025-03-26",
						capabilities: { tools: { listChanged: true } },
						serverInfo: { name: "Office", version: "1" },
					}
				: { tools: [{ name: "search", inputSchema: { type: "object" } }] };
		void server.send({ jsonrpc: "2.0", id, result });
	};
	return {
		transport,
		server,
		fail(value: boolean) {
			unavailable = value;
		},
	};
}

test("a dropped server withdraws its tools until a replacement connects", async () => {
	const registry = createRegistry();
	const manager = new McpManager({ registry });
	let current = catalog();
	const names = () =>
		registry
			.snapshot()
			.tools()
			.map((e) => e.tool.name);
	try {
		await manager.addServer({ id: "docs", transport: () => current.transport });
		expect(names()).toEqual(["mcp__docs__search"]);
		await current.server.close();
		expect(names()).toEqual([]);
		expect(manager.listServers()).toMatchObject([{ connected: false, toolCount: 0, lastError: expect.any(String) }]);
		current = catalog();
		expect(await manager.reconnect("docs")).toMatchObject({ connected: true, toolCount: 1 });
		expect(names()).toEqual(["mcp__docs__search"]);
	} finally {
		await manager.close();
	}
	expect(names()).toEqual([]);
});

test("a failed refresh preserves the last working registration and records the failure until recovery", async () => {
	const registry = createRegistry();
	const manager = new McpManager({ registry });
	const app = catalog();
	try {
		await manager.addServer({ id: "docs", transport: app.transport });
		app.fail(true);
		await expect(manager.refreshServer("docs")).rejects.toThrow("Catalog offline");
		expect(manager.listServers()[0]?.lastError).toContain("Catalog offline");
		expect(registry.snapshot().tools()).toHaveLength(1);
		app.fail(false);
		expect((await manager.refreshServer("docs")).lastError).toBeUndefined();
		await expect(manager.reconnect("docs")).rejects.toThrow(/factory/);
	} finally {
		await manager.close();
	}
});

test("an invalid connection can be replaced without leaving a duplicate entry", async () => {
	const manager = new McpManager();
	const app = catalog();
	app.fail(true);
	try {
		await expect(manager.addServer({ id: " ", transport: app.transport })).rejects.toThrow(/non-empty/);
		await expect(manager.addServer({ id: "docs", transport: app.transport })).rejects.toThrow("Catalog offline");
		expect(manager.listServers()).toMatchObject([
			{ connected: false, lastError: expect.stringContaining("Catalog offline") },
		]);
		await manager.addServer({ id: "docs", transport: catalog().transport, autoHotReload: false });
		expect(manager.listServers()).toHaveLength(1);
		expect(await manager.removeServer("docs")).toBe(true);
		expect(await manager.removeServer("docs")).toBe(false);
		await expect(manager.reconnect("docs")).rejects.toThrow(/Unknown/);
		await expect(manager.refreshServer("docs")).rejects.toThrow(/Unknown/);
	} finally {
		await manager.close();
	}
});

test("a failed observer cannot disconnect a healthy server or replace a discovery error", async () => {
	const registry = createRegistry();
	const failures: unknown[] = [];
	const manager = new McpManager({
		registry,
		onServerReload() {
			throw new Error("Reload observer failed");
		},
		onError(id, error) {
			failures.push([id, error]);
			throw new Error("Diagnostics failed");
		},
	});
	const app = catalog();
	try {
		await expect(manager.addServer({ id: "docs", transport: app.transport })).resolves.toMatchObject({
			connected: true,
			toolCount: 1,
		});
		expect(failures).toEqual([["docs", expect.objectContaining({ message: "Reload observer failed" })]]);
		expect(registry.snapshot().tools()).toHaveLength(1);
		const broken = catalog();
		broken.fail(true);
		await expect(manager.addServer({ id: "offline", transport: broken.transport })).rejects.toThrow(
			"Catalog offline",
		);
		expect(failures).toHaveLength(2);
	} finally {
		await manager.close();
	}
});
test("removing a server reports a transport close failure and still withdraws its tools", async () => {
	const registry = createRegistry();
	const failures: unknown[] = [];
	const manager = new McpManager({
		registry,
		onError: (id, error) => {
			failures.push([id, error]);
		},
	});
	const { transport } = catalog();
	await manager.addServer({ id: "docs", transport });
	const close = transport.close.bind(transport);
	const error = new Error("Close failure");
	transport.close = async () => {
		await close();
		throw error;
	};
	expect(await manager.removeServer("docs")).toBe(true);
	expect(failures).toEqual([["docs", error]]);
	expect(registry.snapshot().tools()).toHaveLength(0);
});

test("cancellation, reply and observer failures reach diagnostics without disconnecting the server", async () => {
	const { transport, server } = catalog();
	const faults: unknown[] = [];
	const manager = new McpManager({
		onError(id, error) {
			faults.push([id, error]);
			throw new Error("Reporter unavailable");
		},
	});
	try {
		await manager.addServer({ id: "docs", transport });
		const client = manager.client("docs");
		if (!client) throw new Error("Missing client");
		const original = transport.send.bind(transport);
		const cancelled = new Error("Cancellation failed");
		const reply = new Error("Reply failed");
		const listener = new Error("Listener failed");
		transport.send = async (message) => {
			if ("result" in message) throw reply;
			if ("method" in message && message.method === "notifications/cancelled") throw cancelled;
			await original(message);
		};
		const controller = new AbortController();
		const pending = client.request("slow", {}, { signal: controller.signal });
		controller.abort();
		await expect(pending).rejects.toThrow(/aborted/);
		await server.send({ jsonrpc: "2.0", id: 42, method: "ping" });
		client.onNotification(() => {
			throw listener;
		});
		await server.send({ jsonrpc: "2.0", method: "notifications/message" });
		await expect.poll(() => faults).toHaveLength(3);
		expect(faults).toEqual(
			expect.arrayContaining([
				["docs", cancelled],
				["docs", reply],
				["docs", listener],
			]),
		);
		expect(client.connected).toBe(true);
	} finally {
		await manager.close();
	}
});

test("failed initialization reports cleanup once and preserves the original error", async () => {
	const { transport } = catalog();
	const failure = new Error("Initialization failed");
	const cleanup = new Error("Cleanup failed");
	const faults: unknown[] = [];
	let closes = 0;
	transport.send = async () => {
		throw failure;
	};
	transport.close = async () => {
		closes++;
		throw cleanup;
	};
	const manager = new McpManager({
		onError: (_id, error) => {
			faults.push(error);
		},
	});
	await expect(manager.addServer({ id: "docs", transport })).rejects.toBe(failure);
	await manager.close();
	expect(faults).toEqual([cleanup, failure]);
	expect(closes).toBe(1);
});

test("a catalog response queued before removal cannot reinstall tools over the new server", async () => {
	const registry = createRegistry();
	const manager = new McpManager({ registry });
	const stale = Promise.withResolvers<readonly McpToolDefinition[]>();
	try {
		await manager.addServer({ id: "docs", transport: catalog().transport });
		const first = manager.client("docs");
		if (!first) throw new Error("Missing client");
		first.listTools = () => stale.promise;
		const inFlight = manager.refreshServer("docs");
		const queued = manager.refreshServer("docs");
		await manager.removeServer("docs");
		await manager.addServer({ id: "docs", transport: catalog().transport });
		stale.resolve([{ name: "old", inputSchema: { type: "object" } }]);
		await Promise.all([
			expect(inFlight).rejects.toThrow("disconnected during refresh"),
			expect(queued).rejects.toThrow("removed during refresh"),
		]);
		expect(
			registry
				.snapshot()
				.tools()
				.map(({ tool }) => tool.name),
		).toEqual(["mcp__docs__search"]);
		expect(manager.listServers()).toMatchObject([{ connected: true, toolCount: 1 }]);
		expect(manager.listServers()[0]?.lastError).toBeUndefined();
	} finally {
		await manager.close();
	}
});
