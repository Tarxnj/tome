import type { TomeServerInstance } from "../../../src/http/http-server.js";
import { LocalMcpTransport } from "../server/local-transport.js";
import { chatAppCaller } from "../../../test/support/connected-app.js";
import { fauxAssistantMessage, fauxToolCall } from "@tome/ai";
import { McpClient } from "@tome/mcp/client";
import { realpathSync } from "node:fs";
import { createServer } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";

describe("remote and local tools", () => {
	const { start, currentCapabilities, directory } = useChatHost();
	it("keeps a remote app credential encrypted and applies it during discovery, tool calls and reconnect", async () => {
		const seen: string[] = [];
		const app = createServer(async (req, res) => {
			const chunks = [];
			for await (const chunk of req) chunks.push(chunk);
			const body = JSON.parse(Buffer.concat(chunks).toString());
			if (
				req.headers.authorization !== "Bearer sample-app-token" &&
				req.headers.authorization !== "Bearer second-account"
			) {
				res.writeHead(401);
				res.end();
				return;
			}
			seen.push(body.method);
			const result =
				body.method === "initialize"
					? {
							protocolVersion: "2025-03-26",
							capabilities: { tools: {} },
							serverInfo: { name: "Calendar", version: "1" },
						}
					: body.method === "tools/list"
						? {
								tools: [
									{
										name: "agenda",
										description: "Read today's events",
										outputSchema: { type: "object", properties: { count: { type: "integer" } } },
										inputSchema: { type: "object", properties: {} },
									},
								],
							}
						: body.params?.arguments?.all
							? {
									content: [{ type: "text", text: `Opening agenda${"📝".repeat(16000)}Last meeting` }],
									structuredContent: { count: 16000 },
								}
							: { content: [{ type: "text", text: "10:00 Project review" }], structuredContent: { count: 1 } };
			res.writeHead(200, { "content-type": "application/json" });
			res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }));
		});
		await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
		try {
			const host = await start();
			const { live, call } = host;
			const callApp = await chatAppCaller(live);
			const addr = app.address();
			if (!addr || typeof addr === "string") throw new Error("Missing test address");
			const created = await call("/api/apps", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					name: "Calendar",
					transport: "http",
					url: `http://127.0.0.1:${addr.port}/mcp`,
					bearerToken: "sample-app-token",
					agentIds: ["agent-tome"],
				}),
			});
			expect(created.status).toBe(201);
			const integration = await created.json();
			expect(integration).toMatchObject({ status: "connected", tools: [{ name: "agenda" }] });
			expect(JSON.stringify(integration)).not.toContain("sample-app-token");
			expect((await live.db.listMcpServersRaw())[0]?.envEnc).not.toContain("sample-app-token");

			await expect(callApp(integration.id, "agenda", {})).resolves.toMatchObject({
				kind: "complete",
				isError: false,
				text: "10:00 Project review",
				structuredOutput: { count: 1 },
			});
			const long = await callApp(integration.id, "agenda", { all: true });
			if (long.kind !== "complete") throw new Error("Expected a completed call.");
			expect(long.structuredOutput).toEqual({ count: 16000 });
			expect(long.text).toMatch(/^Opening agenda📝+\n…\n📝+Last meeting$/u);
			expect(Buffer.byteLength(long.text)).toBeLessThanOrEqual(50 * 1024);
			expect(live.mcp.sources[0]?.bindings[0]).toMatchObject({
				structuredOutputSchema: { type: "object", properties: { count: { type: "integer" } } },
			});
			await live.mcp.connect(integration.id);
			expect(seen.filter((method) => method === "initialize")).toHaveLength(2);
			const appTool = "mcp__calendar__agenda";
			await live.db.updateAgent("agent-tome", { enabledTools: ["read", appTool] });
			const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
			expect((await currentCapabilities(host, chat.id)).tools).toEqual([appTool, "read"]);

			await expect(callApp(integration.id, "agenda", {}, { allow: true, requestState: "old" })).rejects.toThrow(
				"connection changed",
			);
			await live.db.updateChannel(chat.id, { approvalMode: "ask_always" });
			const beforeChange = seen.filter((method) => method === "tools/call").length;
			host.faux.setResponses([
				fauxAssistantMessage([fauxToolCall(appTool, {}, { id: "original-account" })], { stopReason: "toolUse" }),
				fauxAssistantMessage("No action taken."),
			]);
			await live.runtime.sendMessage(chat.id, { content: "Read the calendar on the first account." });
			const pending = () => live.db.approvals.list({ channelId: chat.id, status: "pending" });
			await expect.poll(pending).toHaveLength(1);
			const [wait] = await pending();
			if (!wait) throw new Error("Missing calendar approval");
			const updated = await live.mcp.changeAuthentication(integration.id, {
				method: "token",
				bearerToken: "second-account",
			});
			expect(updated?.status).toBe("connected");
			expect((await live.db.approvals.get(wait.id))?.status).toBe("cancelled");
			await expect
				.poll(async () => (await live.runtime.getChannelDetail(chat.id))?.messages.at(-1)?.content)
				.toBe("No action taken.");
			await expect.poll(() => live.db.approvals.listWakes()).toEqual([]);
			expect(seen.filter((method) => method === "tools/call")).toHaveLength(beforeChange);
			await live.db.updateChannel(chat.id, { approvalMode: "auto_approve" });
			const unexpected = vi
				.spyOn(live.mcp, "invoke")
				.mockResolvedValueOnce({ kind: "confirmation", prompt: "new request", requestState: "opaque" });
			try {
				host.faux.setResponses([
					fauxAssistantMessage([fauxToolCall(appTool, {}, { id: "new-request" })], { stopReason: "toolUse" }),
					fauxAssistantMessage("Stopped."),
				]);
				await live.runtime.sendMessage(chat.id, { content: "Check the agenda once." });
				await expect.poll(() => live.runtime.isChannelRunning(chat.id)).toBe(false);
				const result = (await live.runtime.getChannelDetail(chat.id))?.messages
					.flatMap((m) => m.toolCalls ?? [])
					.find((c) => c.id === "new-request");
				expect(result?.result).toContain("requires confirmation");
			} finally {
				unexpected.mockRestore();
			}
			const project = await live.db.createProject({ name: "Shared folder", projectMachine: "" });
			const work = await live.runtime.createChannel({ agentId: project.id, profileId: "agent-tome" });
			const hasAgenda = async () => (await currentCapabilities(host, work.id)).tools.includes(appTool);
			expect(await hasAgenda()).toBe(false);
			await live.mcp.updateServer(integration.id, { agentIds: ["agent-tome", project.id] });
			expect(await hasAgenda()).toBe(true);
			const beforeRevoke = seen.filter((method) => method === "tools/call").length;
			host.faux.setResponses([
				async () => {
					await live.mcp.updateServer(integration.id, { agentIds: [project.id] });
					return fauxAssistantMessage([fauxToolCall(appTool, {}, { id: "revoked" })], { stopReason: "toolUse" });
				},
				fauxAssistantMessage("Stopped."),
			]);
			await live.runtime.sendMessage(chat.id, { content: "Check the agenda." });
			await expect.poll(() => live.runtime.isChannelRunning(chat.id)).toBe(false);
			const revoked = (await live.runtime.getChannelDetail(chat.id))?.messages
				.flatMap((m) => m.toolCalls ?? [])
				.find((c) => c.id === "revoked");
			expect(revoked?.result).toContain("is not enabled");
			expect(seen.filter((method) => method === "tools/call")).toHaveLength(beforeRevoke);
			expect(await hasAgenda()).toBe(false);
			const after = await currentCapabilities(host, chat.id);
			expect(after.tools).toEqual(["read"]);
			expect(after.prompt).not.toContain("sample-app-token");
			const beforeDisconnect = seen.length;
			await live.mcp.disconnect(integration.id);
			await expect(callApp(integration.id, "agenda", {})).rejects.toThrow("Reconnect it in Apps");
			expect(seen).toHaveLength(beforeDisconnect);
			expect(live.mcp.allowedMcpTools({ id: project.id }, await live.db.listMcpServersRaw()).size).toBe(0);
		} finally {
			await new Promise<void>((resolve) => app.close(() => resolve()));
		}
	});
	it("follows authenticated list changes and reconnects an expired session without repeating its last action", async () => {
		let opened = 0;
		let calls = 0;
		let current = "first";
		let changed: (() => void) | undefined;
		const ids: string[] = [];
		const server = createServer(async (req, res) => {
			if (req.headers.authorization !== "Bearer test") return res.writeHead(401).end();
			if (req.method === "DELETE") return res.writeHead(204).end();
			if (req.method === "GET") {
				ids.push(String(req.headers["mcp-session-id"]));
				res.writeHead(200, { "content-type": "text/event-stream" });
				res.flushHeaders();
				changed = () => res.write('data: {"jsonrpc":"2.0","method":"notifications/tools/list_changed"}\n\n');
				return;
			}
			let body = "";
			for await (const piece of req) body += piece;
			const { id, method } = JSON.parse(body);
			if (id === undefined) return res.writeHead(202).end();
			if (method === "initialize") res.setHeader("mcp-session-id", String(++opened));
			if (method === "tools/call") {
				calls++;
				return res.writeHead(404).end();
			}
			const result =
				method === "initialize"
					? {
							protocolVersion: "2025-11-25",
							capabilities: { tools: { listChanged: true } },
							serverInfo: { name: "fixture" },
						}
					: { tools: [{ name: current, inputSchema: { type: "object" } }] };
			return res
				.writeHead(200, { "content-type": "application/json" })
				.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
		});
		await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
		try {
			const { live } = await start();
			const callApp = await chatAppCaller(live);
			const address = server.address();
			if (!address || typeof address === "string") throw new Error("Missing test address");
			const app = await live.mcp.addServer({
				name: "Things",
				url: `http://127.0.0.1:${address.port}/mcp`,
				transport: "http",
				command: null,
				args: [],
				agentIds: [],
				env: {},
				bearerToken: "test",
			});
			expect(app.tools[0]?.name).toBe("first");
			await vi.waitFor(() => expect(ids).toEqual(["1"]));
			current = "next";
			changed?.();
			const tool = async () => (await live.mcp.listServers())[0]?.tools[0]?.name;
			await vi.waitFor(async () => expect(await tool()).toBe("next"));
			await expect(callApp(app.id, "first", {})).rejects.toThrow(/no longer/);
			current = "after";
			await expect(callApp(app.id, "next", {})).rejects.toThrow(/404/);
			await vi.waitFor(async () => expect(await tool()).toBe("after"));
			expect(opened).toBe(2);
			expect(ids).toEqual(["1", "2"]);
			expect(calls).toBe(1);
			await live.mcp.disconnect(app.id);
		} finally {
			server.closeAllConnections();
			await new Promise<void>((done) => server.close(() => done()));
		}
	});
	async function localTestApp(live: TomeServerInstance) {
		const child = `
			import {createInterface} from "node:readline";
			let changed = false;
			const send = value => console.log(JSON.stringify({jsonrpc:"2.0",...value}));
			for await (const line of createInterface({input:process.stdin})) {
				const {id,method,params} = JSON.parse(line);
				if (!id) continue;
				if (method === "initialize") send({id,result:{protocolVersion:"2025-03-26",capabilities:{tools:{listChanged:true}},serverInfo:{name:"fixture"}}});
				if (method === "tools/list") {
					const name = params.cursor ? changed ? "revised" : "second" : "first";
					send({id,result:{tools:[{name,description:"Résumé",inputSchema:{type:"object"}}],...(!params.cursor ? {nextCursor:"more"}:{})}});
				}
				if (method === "tools/call") {
					send({id,result:{content:[{type:"text",text:process.env.EXPLICIT_APP_VALUE+":"+Boolean(process.env.TOME_PRIVATE_TEST_SENTINEL)+":"+process.cwd()}]}});
					changed=true;
					send({method:"notifications/tools/list_changed"});
				}
			}`;
		return live.mcp.addServer({
			name: "Local fixture",
			cwd: directory(),
			transport: "stdio",
			url: null,
			command: process.execPath,
			args: ["--input-type=module", "-e", child],
			env: { EXPLICIT_APP_VALUE: "passed" },
			agentIds: ["agent-tome"],
		});
	}

	it.each(["remove", "disconnect", "reconnect", "close"] as const)(
		"waits for the previous app program on %s without exposing stale tools",
		async (operation) => {
			const { live } = await start();
			const app = await localTestApp(live);
			const entered = Promise.withResolvers<void>();
			const release = Promise.withResolvers<void>();
			const original = LocalMcpTransport.prototype.close;
			const close = vi.spyOn(LocalMcpTransport.prototype, "close").mockImplementationOnce(async function (
				this: LocalMcpTransport,
			) {
				entered.resolve();
				await release.promise;
				await original.call(this);
			});
			const starting = vi.spyOn(LocalMcpTransport.prototype, "start");
			const removing = operation === "remove";
			const retiring = removing ? live.mcp.removeServer(app.id) : live.mcp.disconnect(app.id);
			try {
				await entered.promise;
				expect(live.mcp.sources).toEqual([]);
				if (removing) {
					await expect(live.mcp.connect(app.id)).rejects.toThrow(/not found/i);
				} else {
					let finished = false;
					const next =
						operation === "close"
							? live.mcp.close()
							: operation === "reconnect"
								? live.mcp.connect(app.id)
								: live.mcp.disconnect(app.id);
					const settled = next.finally(() => {
						finished = true;
					});
					try {
						await new Promise<void>((resolve) => setImmediate(resolve));
						expect(finished).toBe(false);
						expect(starting).not.toHaveBeenCalled();
						expect(live.mcp.sources).toEqual([]);
					} finally {
						release.resolve();
						await settled;
					}
				}
			} finally {
				release.resolve();
				close.mockRestore();
				starting.mockRestore();
				await retiring;
			}
			expect(live.mcp.sources).toHaveLength(operation === "reconnect" ? 1 : 0);
		},
	);

	it("ignores a tool list that arrives as the local app closes", async () => {
		const { live } = await start();
		const original = McpClient.prototype.listTools;
		const list = vi.spyOn(McpClient.prototype, "listTools").mockImplementationOnce(async function (this: McpClient) {
			const tools = await original.call(this);
			await this.close();
			return tools;
		});
		try {
			const app = await localTestApp(live);
			expect(app).toMatchObject({ status: "error", tools: [] });
			expect(live.mcp.sources).toEqual([]);
			await live.mcp.connect(app.id);
			expect(live.mcp.sources[0]?.bindings.map(({ tool }) => tool.name)).toEqual(["first", "second"]);
		} finally {
			list.mockRestore();
		}
	});

	it("checks current app access when a slow reconnect read older settings", async () => {
		const { live } = await start();
		const call = await chatAppCaller(live);
		const project = await live.db.createProject({ name: "Other" });
		const app = await localTestApp(live);
		const stale = await live.db.getMcpServer(app.id);
		const entered = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const read = vi.spyOn(live.db, "getMcpServer").mockImplementationOnce(async () => {
			entered.resolve();
			await release.promise;
			return stale;
		});
		const connecting = live.mcp.connect(app.id);
		try {
			await entered.promise;
			await live.mcp.updateServer(app.id, { agentIds: [project.id] });
		} finally {
			release.resolve();
			read.mockRestore();
			await connecting;
		}
		await expect(call(app.id, "first", {})).rejects.toThrow(/access|available|connection changed/i);
	});

	it("discovers paginated tools and refreshes live from a local app with an isolated environment", async () => {
		const { live } = await start();
		const callApp = await chatAppCaller(live);
		vi.stubEnv("TOME_PRIVATE_TEST_SENTINEL", "only-in-host");
		try {
			const app = await localTestApp(live);
			expect(app.tools.map((t) => t.name)).toEqual(["first", "second"]);
			expect(app.tools[0]?.description).toBe("Résumé");
			await expect(callApp(app.id, "first", {})).resolves.toMatchObject({
				text: `passed:false:${realpathSync(directory())}`,
			});
			await expect
				.poll(async () => (await live.mcp.listServers())[0]?.tools.map((t) => t.name))
				.toEqual(["first", "revised"]);
			await expect(callApp(app.id, "second", {})).rejects.toThrow(/no longer available/);
			await expect(callApp(app.id, "revised", {})).resolves.toMatchObject({
				text: `passed:false:${realpathSync(directory())}`,
			});
			expect(app).toMatchObject({ transport: "stdio", cwd: directory() });
			await live.mcp.connect(app.id);
			await expect(callApp(app.id, "first", {})).resolves.toMatchObject({
				text: `passed:false:${realpathSync(directory())}`,
			});
			expect(await live.mcp.removeServer(app.id)).toBe(true);
			expect(await live.mcp.listServers()).toHaveLength(0);
		} finally {
			vi.unstubAllEnvs();
		}
	});
});
