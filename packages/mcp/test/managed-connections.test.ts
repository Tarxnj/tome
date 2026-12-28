import { createRegistry } from "@tome/agent";
import { expect, test, vi } from "vitest";
import { createInMemoryMcpPair, McpClient, McpManager, type McpToolDefinition } from "../src/index.ts";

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

test("reports client cleanup failures without hiding an initial discovery error", async () => {
	const app = catalog();
	app.fail(true);
	const errors: unknown[] = [];
	const cleanup = new Error("Failed to close");
	app.transport.close = async () => {
		throw cleanup;
	};
	const manager = new McpManager({
		onError: (_id, error) => {
			errors.push(error);
		},
	});
	await expect(manager.addServer({ id: "reports", transport: app.transport })).rejects.toThrow("Catalog offline");
	await manager.close();
	expect(errors).toEqual([cleanup, expect.objectContaining({ message: expect.stringContaining("Catalog offline") })]);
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

test("a bad replacement configuration leaves the working server connected", async () => {
	const registry = createRegistry();
	const manager = new McpManager({ registry });
	try {
		await manager.addServer({ id: "docs", transport: catalog().transport });
		const current = manager.client("docs");
		await expect(
			manager.addServer({
				id: "docs",
				requestTimeoutMs: -1,
				transport: () => {
					throw new Error("Should validate before opening the transport");
				},
			}),
		).rejects.toThrow(/timeout/i);
		await expect(
			manager.addServer({
				id: "docs",
				transport: () => {
					throw new Error("Missing configuration");
				},
			}),
		).rejects.toThrow("Missing configuration");
		expect(manager.client("docs")).toBe(current);
		expect(current?.connected).toBe(true);
		expect(registry.snapshot().tools()).toHaveLength(1);
	} finally {
		await manager.close();
	}
});

test("a reconnect waiting for cleanup cannot discard a newer connection", async () => {
	const manager = new McpManager();
	const old = catalog();
	const replacement = catalog();
	const cleanup = Promise.withResolvers<void>();
	const close = old.transport.close.bind(old.transport);
	old.transport.close = async () => {
		await close();
		await cleanup.promise;
	};
	const next = catalog();
	let first = true;
	try {
		await manager.addServer({
			id: "docs",
			transport: () => {
				if (!first) return next.transport;
				first = false;
				return old.transport;
			},
		});
		const reconnect = manager.reconnect("docs");
		await manager.addServer({ id: "docs", transport: replacement.transport });
		const chosen = manager.client("docs");
		cleanup.resolve();
		await expect(reconnect).rejects.toThrow();
		expect(manager.client("docs")).toBe(chosen);
		expect(chosen?.connected).toBe(true);
	} finally {
		cleanup.resolve();
		await manager.close();
	}
});

test("coalesces a burst while discovery is blocked and still publishes the last change", async () => {
	const registry = createRegistry();
	const manager = new McpManager({ registry });
	const app = catalog();
	const started = Promise.withResolvers<void>(),
		release = Promise.withResolvers<void>();
	let reads = 0;
	try {
		await manager.addServer({ id: "docs", transport: app.transport });
		const client = manager.client("docs");
		if (!client) throw new Error("Expected a connection");
		client.listTools = async () => {
			const revision = ++reads;
			if (revision === 1) {
				started.resolve();
				await release.promise;
			}
			return [{ name: revision === 1 ? "before" : "now", inputSchema: { type: "object" } }];
		};
		const changed = () => app.server.send({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
		await changed();
		await started.promise;
		await Promise.all(Array.from({ length: 100 }, changed));
		release.resolve();
		await new Promise<void>((done) => setImmediate(done));
		expect(
			registry
				.snapshot()
				.tools()
				.map((t) => t.tool.name),
		).toEqual(["mcp__docs__now"]);
		expect(reads).toBe(2);
	} finally {
		release.resolve();
		await manager.close();
	}
});

test("an MCP client cannot shadow another owner's registry entry", async () => {
	const registry = createRegistry();
	const original = registry.install({ name: "mcp:notes" });
	const manager = new McpManager({ registry });
	let attempts = 0;
	try {
		await expect(
			manager.addServer({
				id: "notes",
				transport: () => {
					attempts++;
					return catalog().transport;
				},
			}),
		).rejects.toThrow(/mcp:notes/);
		expect(attempts).toBe(0);
	} finally {
		await manager.close();
	}
	expect(registry.snapshot().extension(original.name)).toBe(original);
});

test.each(["refresh", "disconnect", "remove"] as const)(
	"a stale MCP %s leaves another loader's new registration alone",
	async (operation) => {
		const registry = createRegistry();
		const manager = new McpManager({ registry });
		const app = catalog();
		try {
			await manager.addServer({ id: "notes", transport: app.transport });
			const next = registry.install({ name: "mcp:notes" });
			if (operation === "refresh") await expect(manager.refreshServer("notes")).rejects.toThrow(/mcp:notes/);
			if (operation === "disconnect") await app.server.close();
			await manager.removeServer("notes");
			expect(registry.snapshot().extension(next.name)).toBe(next);
		} finally {
			await manager.close();
		}
	},
);

test("a registry veto keeps the current connection reachable for removal after the rule clears", async () => {
	const registry = createRegistry();
	const errors: unknown[] = [];
	const manager = new McpManager({
		registry,
		onError: (_id, error) => {
			errors.push(error);
		},
	});
	const current = catalog();
	await manager.addServer({ id: "stock", transport: current.transport });
	const first = manager.client("stock");
	const release = registry.beforeChange?.(() => {
		throw Error("Still in use");
	});
	try {
		await expect(manager.removeServer("stock")).rejects.toThrow("Still in use");
		await expect(manager.addServer({ id: "stock", transport: current.transport })).rejects.toThrow("Still in use");
		expect(manager.client("stock")).toBe(first);
		const replacement = catalog();
		const failed = new Error("Failed to discard the unused transport");
		replacement.transport.close = () => {
			throw failed;
		};
		await expect(manager.addServer({ id: "stock", transport: replacement.transport })).rejects.toThrow(
			"Still in use",
		);
		expect(errors).toEqual([failed]);
		expect(manager.client("stock")).toBe(first);
		expect(first?.connected).toBe(true);
	} finally {
		release?.();
		await manager.close();
		await first?.close();
	}
	expect(registry.snapshot().extension("mcp:stock")).toBeUndefined();
});

test("a manager honors the catalog budget before replacing or opening a connection", async () => {
	const registry = createRegistry();
	const manager = new McpManager({ registry });
	try {
		await expect(
			manager.addServer({ id: "docs", transport: catalog().transport, maxCatalogBytes: 1 }),
		).rejects.toThrow(/catalog/i);
		expect(registry.snapshot().tools()).toHaveLength(0);
		let attempts = 0;
		await expect(
			manager.addServer({
				id: "docs",
				transport: () => {
					attempts++;
					return catalog().transport;
				},
				maxCatalogBytes: -1,
			}),
		).rejects.toThrow(/maxCatalogBytes/);
		expect(attempts).toBe(0);
	} finally {
		await manager.close();
	}
});

test("removal triggered by a registry observer cannot leave a detached tool installed", async () => {
	const registry = createRegistry();
	const manager = new McpManager({ registry });
	let removal: Promise<boolean> | undefined;
	const stop = registry.subscribe(() => {
		if (registry.snapshot().extension("mcp:docs")) removal = manager.removeServer("docs");
	});
	try {
		await expect(manager.addServer({ id: "docs", transport: catalog().transport })).rejects.toThrow(/disconnected/);
		expect(await removal).toBe(true);
		expect(manager.listServers()).toEqual([]);
		expect(registry.snapshot().tools()).toHaveLength(0);
	} finally {
		stop();
		await manager.close();
	}
});

test.each(["remove", "replace"])("%s keeps a newer connection installed by an observer", async (operation) => {
	const registry = createRegistry();
	const manager = new McpManager({ registry });
	const add = () => manager.addServer({ id: "docs", transport: catalog().transport });
	await add();
	let replacement: Promise<unknown> | undefined;
	const stop = registry.subscribe(() => {
		if (registry.snapshot().extension("mcp:docs")) return;
		stop();
		replacement = add();
	});
	try {
		if (operation === "remove") await manager.removeServer("docs");
		else await expect(add()).rejects.toThrow(/replaced during removal/);
		await expect(replacement).resolves.toMatchObject({ connected: true });
		expect(manager.client("docs")?.connected).toBe(true);
		expect(registry.snapshot().tools()).toHaveLength(1);
	} finally {
		stop();
		await manager.close();
	}
});

test("a catalog event cannot silently re-enable a registration withdrawn by its owner", async () => {
	const registry = createRegistry();
	const manager = new McpManager({ registry });
	try {
		await manager.addServer({ id: "reports", transport: () => catalog().transport });
		registry.uninstall("mcp:reports");
		await expect(manager.refreshServer("reports")).rejects.toThrow(/withdrawn/);
		expect(registry.snapshot().tools()).toHaveLength(0);
		await manager.reconnect("reports");
		expect(registry.snapshot().tools()).toHaveLength(1);
	} finally {
		await manager.close();
	}
});

test.each([0, 1, 2])(
	"waits for removed transports before finishing shutdown with %i blocked withdrawals",
	async (blocked) => {
		const registry = createRegistry();
		const manager = new McpManager({ registry });
		const old = catalog();
		const entered = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const close = old.transport.close.bind(old.transport);
		old.transport.close = async () => {
			entered.resolve();
			await release.promise;
			await close();
		};
		await manager.addServer({ id: "old", transport: old.transport });
		for (let id = 0; id < blocked; id++) await manager.addServer({ id: `p${id}`, transport: catalog().transport });
		const previous = manager.client("old");
		const removal = manager.removeServer("old");
		expect(previous?.connected).toBe(false);
		await entered.promise;
		expect(manager.client("old")).toBeUndefined();
		const allow = registry.beforeChange?.(() => {
			throw new Error("In use");
		});
		let finished = false;
		const shutdown = manager
			.close()
			.then(
				() => undefined,
				(error: unknown) => error,
			)
			.finally(() => {
				finished = true;
			});
		try {
			await new Promise<void>((resolve) => setImmediate(resolve));
			expect(finished).toBe(false);
			release.resolve();
			expect(await removal).toBe(true);
			const outcome = await shutdown;
			if (!blocked) expect(outcome).toBeUndefined();
			else if (blocked === 1) expect(outcome).toMatchObject({ message: "In use" });
			else expect(outcome).toBeInstanceOf(AggregateError);
			expect(manager.listServers()).toHaveLength(blocked);
		} finally {
			release.resolve();
			allow?.();
			await shutdown;
			await manager.close();
		}
	},
);

test("refreshes queued by the transport cannot publish a stale result after a newer one", async () => {
	const app = catalog();
	const manager = new McpManager();
	try {
		await manager.addServer({ id: "docs", transport: app.transport, prefix: "docs_" });
		const client = manager.client("docs");
		if (!client) throw new Error("Missing client");
		const stale = Promise.withResolvers<readonly McpToolDefinition[]>();
		let next: Promise<unknown> | undefined;
		const fetch = vi.spyOn(client, "listTools").mockImplementationOnce(() => {
			next = manager.refreshServer("docs");
			return stale.promise;
		});
		const first = manager.refreshServer("docs");
		await new Promise<void>((resolve) => setImmediate(resolve));
		const started = fetch.mock.calls.length;
		stale.resolve([]);
		await Promise.all([first, next]);
		expect(started).toBe(1);
		expect(fetch).toHaveBeenCalledTimes(2);
		expect(manager.listServers()[0]?.toolCount).toBe(1);
	} finally {
		await manager.close();
	}
});

test("ignores callbacks already in flight after a server is replaced", async () => {
	const onClose = vi.spyOn(McpClient.prototype, "onClose");
	const onList = vi.spyOn(McpClient.prototype, "onListChange");
	const reloaded = vi.fn();
	const manager = new McpManager({ onServerReload: reloaded });
	try {
		const first = catalog();
		const send = vi.spyOn(first.transport, "send");
		const clientInfo = { name: "me", version: "1" };
		await manager.addServer({
			id: "a",
			transport: first.transport,
			clientInfo,
			clientCapabilities: { notes: {} },
			inputHandlers: { "roots/list": () => ({ roots: [] }) },
			logLevel: "error",
		});
		expect(send.mock.calls[0]?.[0]).toMatchObject({ params: { clientInfo, capabilities: { notes: {}, roots: {} } } });
		const staleClose = onClose.mock.calls[0]?.[0];
		const staleList = onList.mock.calls[0]?.[0];
		if (!staleClose || !staleList) throw new Error("Missing subscription");
		await manager.addServer({ id: "a", transport: catalog().transport });
		await staleList(new Set(["tools"]));
		staleClose();
		expect(reloaded).toHaveBeenCalledTimes(2);
		expect(manager.listServers()).toMatchObject([{ connected: true, toolCount: 1 }]);
	} finally {
		await manager.close();
		onClose.mockRestore();
		onList.mockRestore();
	}
});
