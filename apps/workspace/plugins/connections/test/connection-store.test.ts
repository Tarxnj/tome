import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CreateMcpServerSchema, readSchema } from "@tome/shared";
import { afterEach, beforeEach, expect, it } from "vitest";
import { TomeDb } from "../../../src/storage/database.js";

let dir: string;
let db: TomeDb;
beforeEach(async () => {
	dir = await mkdtemp(join(tmpdir(), "tome-apps-"));
	db = await TomeDb.open(dir);
});
afterEach(async () => {
	await db.close();
	await rm(dir, { recursive: true, force: true });
});

it("normalizes only the active endpoint and supplies omitted fields", () => {
	expect(readSchema(CreateMcpServerSchema, { name: " Local ", transport: "stdio", command: " node " })).toEqual({
		name: "Local",
		transport: "stdio",
		command: "node",
		url: null,
		args: [],
		env: {},
		agentIds: [],
	});
	expect(
		readSchema(CreateMcpServerSchema, { name: "Remote", transport: "http", url: " https://example.org/mcp " }),
	).toEqual({
		name: "Remote",
		transport: "http",
		url: "https://example.org/mcp",
		command: null,
		args: [],
		env: {},
		agentIds: [],
	});
});

it("keeps a local app's arguments, access and enabled state through separate edits and a restart", async () => {
	const app = await db.createMcpServer({
		slug: "files",
		name: "Files",
		transport: "stdio",
		command: "node",
		args: ["service.js", "two words"],
		url: null,
		envEnc: "ciphertext",
		agentIds: [],
	});
	expect(app.env).toEqual({});
	expect(app).not.toHaveProperty("envEnc");
	await db.sqlite.run("UPDATE tome_app_mcp_servers SET url = 'https://unused.example'");
	await db.updateMcpServer(app.id, { enabled: false });
	await db.updateMcpServer(app.id, { agentIds: ["assistant"] });
	await db.close();
	db = await TomeDb.open(dir);
	expect(await db.listMcpServersRaw()).toMatchObject([
		{
			id: app.id,
			command: "node",
			args: app.args,
			url: null,
			enabled: false,
			agentIds: ["assistant"],
			envEnc: "ciphertext",
		},
	]);
	await db.updateMcpServer(app.id, { enabled: true });
	expect(await db.listMcpServersRaw()).toMatchObject([{ enabled: true, agentIds: ["assistant"] }]);
});

it("rejects malformed remote endpoints and invalid agent restrictions instead of granting all agents access", async () => {
	const app = await db.createMcpServer({
		slug: "remote",
		name: "Remote",
		transport: "http",
		command: null,
		args: [],
		url: "https://example.org/mcp",
		envEnc: null,
		agentIds: ["assistant"],
	});
	expect(await db.listMcpServersRaw()).toMatchObject([
		{ transport: "http", url: app.url, command: null, envEnc: null },
	]);
	await db.sqlite.run("UPDATE tome_app_mcp_servers SET command = 'unused'");
	expect(await db.listMcpServersRaw()).toMatchObject([{ transport: "http", url: app.url, command: null }]);
	await db.sqlite.run("UPDATE tome_app_mcp_servers SET agent_ids_json = ?", "[42]");
	await expect(db.listMcpServersRaw()).rejects.toThrow(/invalid list/i);
	await db.sqlite.run("UPDATE tome_app_mcp_servers SET agent_ids_json = '[]', url = ' '");
	await expect(db.listMcpServersRaw()).rejects.toThrow(/endpoint/i);
	expect(await db.deleteMcpServer(app.id)).toBe(true);
	expect(await db.updateMcpServer(app.id, { enabled: true })).toBe(false);
	expect(await db.deleteMcpServer(app.id)).toBe(false);
});

it("keeps a peer's private endpoint separate from its public card and handles damaged skill data", async () => {
	const url = "https://example.org/agent";
	const peer = await db.createA2aPeer({
		slug: "editor",
		name: "Editor",
		url,
		description: "Draft and edit",
		authTokenEnc: "protected",
		skills: [],
		status: "disconnected",
		lastError: null,
	});
	expect(peer.hasAuthToken).toBe(true);
	expect(peer).not.toHaveProperty("authTokenEnc");
	expect(await db.listA2aPeersRaw()).toMatchObject([{ rpcUrl: url, authTokenEnc: "protected" }]);
	const skills = [{ id: "draft", name: "Draft", description: "Write a draft" }];
	await db.updateA2aPeer(peer.id, { rpcUrl: `${url}/rpc`, skills, status: "connected", description: "Ready" });
	await db.updateA2aPeer(peer.id, { enabled: false });
	expect(await db.listA2aPeersRaw()).toMatchObject([
		{ url, rpcUrl: `${url}/rpc`, skills, status: "connected", description: "Ready", enabled: false },
	]);
	await db.sqlite.run("UPDATE tome_app_a2a_peers SET skills_json = 'broken', status = 'connected'");
	expect(await db.listA2aPeersRaw()).toMatchObject([
		{ skills: [], status: "error", lastError: expect.stringMatching(/reconnect/i) },
	]);
	for (const data of ["{", "[true]"]) {
		await db.sqlite.run("UPDATE tome_app_a2a_peers SET skills_json = ?, status = 'unknown'", data);
		expect(await db.listA2aPeersRaw()).toMatchObject([{ skills: [], status: "disconnected" }]);
	}
	expect(await db.deleteA2aPeer(peer.id)).toBe(true);
	expect(await db.updateA2aPeer(peer.id, { enabled: true })).toBe(false);
	expect(await db.deleteA2aPeer(peer.id)).toBe(false);
});
