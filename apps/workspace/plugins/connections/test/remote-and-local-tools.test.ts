import { createServer } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { useChatHost } from "../../../test/support/chat-host.js";

describe("remote and local tools", () => {
	const { start, currentCapabilities } = useChatHost();
	it("keeps a remote app credential encrypted and applies it during discovery, tool calls and reconnect", async () => {
		const seen: string[] = [];
		const app = createServer(async (req, res) => {
			const chunks = [];
			for await (const chunk of req) chunks.push(chunk);
			const body = JSON.parse(Buffer.concat(chunks).toString());
			if (req.headers.authorization !== "Bearer sample-app-token") {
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
										inputSchema: { type: "object", properties: {} },
									},
								],
							}
						: { content: [{ type: "text", text: "10:00 Project review" }] };
			res.writeHead(200, { "content-type": "application/json" });
			res.end(JSON.stringify({ jsonrpc: "2.0", id: body.id, result }));
		});
		await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
		try {
			const host = await start();
			const { live, call } = host;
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
			expect((await live.mcp.callTool(integration.id, "agenda", {})).text).toContain("10:00");
			await live.mcp.connect(integration.id);
			expect(seen.filter((method) => method === "initialize")).toHaveLength(2);
			const appTool = "mcp__calendar__agenda";
			await live.db.updateAgent("agent-tome", { enabledTools: ["read", appTool] });
			const chat = await live.runtime.createChannel({ agentId: "agent-tome" });
			expect((await currentCapabilities(host, chat.id)).tools).toEqual([appTool, "read"]);
			const project = await live.db.createProject({ name: "Shared folder", projectMachine: "" });
			const work = await live.runtime.createChannel({ agentId: project.id, profileId: "agent-tome" });
			const hasAgenda = async () => (await currentCapabilities(host, work.id)).tools.includes(appTool);
			expect(await hasAgenda()).toBe(false);
			await live.mcp.updateServer(integration.id, { agentIds: ["agent-tome", project.id] });
			expect(await hasAgenda()).toBe(true);
			await live.mcp.updateServer(integration.id, { agentIds: [project.id] });
			expect(await hasAgenda()).toBe(false);
			const after = await currentCapabilities(host, chat.id);
			expect(after.tools).toEqual(["read"]);
			expect(after.prompt).not.toContain("sample-app-token");
		} finally {
			await new Promise<void>((resolve) => app.close(() => resolve()));
		}
	});
	it("discovers paginated tools and refreshes live from a local app with an isolated environment", async () => {
		const { live } = await start();
		vi.stubEnv("TOME_PRIVATE_TEST_SENTINEL", "only-in-host");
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
					send({id,result:{content:[{type:"text",text:process.env.EXPLICIT_APP_VALUE+":"+Boolean(process.env.TOME_PRIVATE_TEST_SENTINEL)}]}});
					changed=true;
					send({method:"notifications/tools/list_changed"});
				}
			}`;
		try {
			const app = await live.mcp.addServer({
				name: "Local fixture",
				transport: "stdio",
				url: null,
				command: process.execPath,
				args: ["--input-type=module", "-e", child],
				env: { EXPLICIT_APP_VALUE: "passed" },
				agentIds: ["agent-tome"],
			});
			expect(app.tools.map((t) => t.name)).toEqual(["first", "second"]);
			expect(app.tools[0]?.description).toBe("Résumé");
			expect((await live.mcp.callTool(app.id, "first", {})).text).toBe("passed:false");
			await vi.waitFor(async () =>
				expect((await live.mcp.listServers())[0]?.tools.map((t) => t.name)).toEqual(["first", "revised"]),
			);
			await expect(live.mcp.callTool(app.id, "second", {})).rejects.toThrow(/no longer available/);
			expect((await live.mcp.callTool(app.id, "revised", {})).text).toBe("passed:false");
			expect(await live.mcp.removeServer(app.id)).toBe(true);
			expect(await live.mcp.listServers()).toHaveLength(0);
		} finally {
			vi.unstubAllEnvs();
		}
	});
});
