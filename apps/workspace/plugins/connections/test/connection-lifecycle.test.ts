import { afterEach, expect, it, vi } from "vitest";
import { startServer } from "../../../test/host/fixtures/test-server.js";
import { LocalMcpTransport } from "../server/local-transport.js";

vi.mock("@tome/mcp/client", async (original) => {
	const lib = await original<typeof import("@tome/mcp/client")>();
	return {
		...lib,
		HttpMcpTransport: class extends lib.HttpMcpTransport {
			constructor(options: ConstructorParameters<typeof lib.HttpMcpTransport>[0]) {
				super({ ...options, url: "https://another.example.test/mcp" });
			}
			override async start() {
				await super.start();
				this.onerror?.(new Error("private transport details"));
			}
		},
	};
});

afterEach(() => {
	vi.restoreAllMocks();
});

it.each(["disable", "remove", "close"] as const)(
	"cancels a pending app start on %s while configuration loads",
	async (action) => {
		const {
			server: { db, mcp },
		} = await startServer();
		const { id } = await db.createMcpServer({
			slug: "files",
			name: "Files",
			transport: "stdio",
			command: process.execPath,
			args: ["-e", ""],
			url: null,
			agentIds: [],
			envEnc: null,
		});
		const app = await db.getMcpServer(id);
		const loading = Promise.withResolvers<void>();
		const read = Promise.withResolvers<void>();
		const start = vi
			.spyOn(LocalMcpTransport.prototype, "start")
			.mockRejectedValue(new Error("Stale connection started"));
		vi.spyOn(db, "getMcpServer").mockImplementationOnce(async () => {
			loading.resolve();
			await read.promise;
			return app;
		});
		const pending = mcp.connect(id);
		await loading.promise;
		try {
			if (action === "remove") await mcp.removeServer(id);
			else if (action === "disable") await mcp.updateServer(id, { enabled: false });
			else await mcp.close();
		} finally {
			read.resolve();
			await pending;
		}
		expect(start).not.toHaveBeenCalled();
		expect(mcp.sources).toEqual([]);
		if (action === "disable") {
			await mcp.updateServer(id, { enabled: true });
			expect(start).toHaveBeenCalledTimes(1);
		}
	},
);

it("rejects conflicting sign-in modes and Gmail permissions on an unrelated app", async () => {
	const {
		server: { mcp, db },
	} = await startServer();
	const input = {
		name: "Files",
		transport: "http" as const,
		url: "https://app.example.test/mcp",
		command: null,
		args: [],
		agentIds: [],
		env: {},
	};
	await expect(mcp.addServer({ ...input, browserSignIn: true, bearerToken: "fixture" })).rejects.toThrow(
		"one sign-in method",
	);
	await expect(mcp.addServer({ ...input, gmailCompose: true })).rejects.toThrow("Gmail");
	expect(await db.listMcpServersRaw()).toEqual([]);
});

it("does not disclose a failed app's configuration in the startup warning", async () => {
	const {
		server: { mcp, db },
	} = await startServer();
	const warn = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	await db.createMcpServer({
		slug: "files",
		name: "Files",
		transport: "stdio",
		command: "missing",
		args: [],
		url: null,
		agentIds: [],
		envEnc: "damaged",
	});
	await mcp.init();
	await mcp.waitForTools(["mcp__files__read"]);
	expect(warn).toHaveBeenCalledWith("Could not start a connected app. Check Apps for details.");
	expect(await mcp.listServers()).toMatchObject([{ status: "error" }]);
});

it("does not revive a closed service from delayed discovery", async () => {
	const {
		server: { db, mcp },
	} = await startServer();
	const { id } = await db.createMcpServer({
		slug: "files",
		name: "Files",
		transport: "stdio",
		command: process.execPath,
		args: ["-e", ""],
		url: null,
		agentIds: [],
		envEnc: null,
	});
	const start = vi.spyOn(LocalMcpTransport.prototype, "start");
	const init = mcp.init();
	await mcp.close();
	await init;
	await expect(mcp.connect(id)).rejects.toThrow("closed");
	expect(start).not.toHaveBeenCalled();
});

it("refuses a transport requesting a different origin before sending credentials", async () => {
	const {
		server: { mcp },
	} = await startServer();
	const network = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("Unexpected network request"));
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const app = await mcp.addServer({
		name: "Files",
		transport: "http",
		url: "https://app.example.test/mcp",
		command: null,
		args: [],
		agentIds: [],
		env: {},
		bearerToken: "fixture",
	});
	expect(network).not.toHaveBeenCalled();
	expect(app).toMatchObject({ status: "error", lastError: expect.stringContaining("different origin") });
	expect(warning).toHaveBeenCalledWith("A background operation for a connected app failed.");
	expect(JSON.stringify(warning.mock.calls)).not.toContain("private transport details");
});
