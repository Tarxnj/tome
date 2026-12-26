import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CreateMcpServerSchema, readSchema } from "@tome/shared";
import { afterEach, beforeEach, expect, it } from "vitest";
import { replaceMcpCredentials } from "../server/connection-store.js";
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

it("keeps a local app's arguments, access and enabled state through concurrent edits and a restart", async () => {
	const app = await db.createMcpServer({
		slug: "files",
		cwd: dir,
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
	await Promise.all([
		db.updateMcpServer(app.id, { enabled: false }),
		db.updateMcpServer(app.id, { agentIds: ["assistant"] }),
	]);
	await db.close();
	db = await TomeDb.open(dir);
	expect(await db.listMcpServersRaw()).toMatchObject([
		{
			id: app.id,
			command: "node",
			cwd: dir,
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
	await Promise.all([
		db.updateA2aPeer(peer.id, { enabled: false }),
		db.updateA2aPeer(peer.id, { rpcUrl: `${url}/rpc`, skills, status: "connected", description: "Ready" }),
	]);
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

it("upgrades a saved command without changing its arguments, environment or workspace access", async () => {
	const before = await db.createMcpServer({
		name: "Old reports",
		slug: "old_reports",
		transport: "stdio",
		url: null,
		command: "archive",
		args: ["today"],
		envEnc: "kept",
		agentIds: ["reports"],
	});
	await db.sqlite.exec(
		"ALTER TABLE tome_app_mcp_servers DROP COLUMN cwd; DELETE FROM tome_app_migrations WHERE id>=22;",
	);
	await db.close();
	db = await TomeDb.open(dir);
	const old = await db.getMcpServer(before.id);
	expect(old).toMatchObject({ command: "archive", args: ["today"], envEnc: "kept", agentIds: ["reports"] });
	expect(old).not.toHaveProperty("cwd");
	expect(await db.sqlite.get("SELECT name FROM tome_app_migrations WHERE id=22")).toMatchObject({
		name: "app-working-folders",
	});
});

it("retires an app’s saved permissions and parked requests when a replacement reuses the name", async () => {
	const input = {
		slug: "team_docs",
		name: "Team Docs",
		transport: "http" as const,
		url: "https://work.example/mcp",
		envEnc: null,
		args: [],
		command: null,
		agentIds: [],
	};
	const app = await db.createMcpServer(input);
	const toolName = "mcp__team_docs__send";
	const other = "mcp__team_docs_2__send";
	const agentId = "agent-tome";
	const channelId = "reports";
	const scope = "mcp__team_docs";
	const sample = {
		runId: "outstanding",
		channelId,
		agentId,
		toolName,
		args: {},
		argsHash: "hash",
		scope,
		reason: "test",
	};
	for (const status of ["allow_conversation", "allow_once", "allow_always", "pending"] as const) {
		const { approval } = await db.approvals.request({ ...sample, toolCallId: status });
		if (status !== "pending") await db.approvals.decide(approval.id, status);
	}
	const grant = (toolName: string, scopePattern: string, decision: "allow" | "deny" = "allow") =>
		db.approvals.createRule({ agentId, toolName, scopePattern, decision });
	const allow = await grant(toolName, "*");
	const remote = await grant("*", "remote:pc:mcp__team_docs__send:sha256:42");
	const distinct = await grant(other, "*");
	const block = await grant(toolName, "*", "deny");
	const conversation = () => db.approvals.hasConversationAllowance(channelId, agentId, toolName, scope);
	expect(await conversation()).toBe(true);
	await db.sqlite.exec(
		"CREATE TEMP TRIGGER refuse_rule_change BEFORE UPDATE ON tome_app_approval_rules BEGIN SELECT RAISE(ABORT,'policy write failed'); END",
	);
	await expect(replaceMcpCredentials(db.sqlite, app.id, null, "new", "replace")).rejects.toThrow(
		"policy write failed",
	);
	await expect(db.deleteMcpServer(app.id)).rejects.toThrow("policy write failed");
	expect((await db.getMcpServer(app.id))?.envEnc).toBeNull();
	expect(await conversation()).toBe(true);
	await db.sqlite.exec("DROP TRIGGER refuse_rule_change");
	await db.deleteMcpServer(app.id);
	await db.createMcpServer({ ...input, url: "https://other.example/mcp" });
	expect(await conversation()).toBe(false);
	const rules = await db.approvals.listRules();
	expect(rules.filter((r) => r.decision === "allow").map((r) => r.id)).toEqual([distinct.id]);
	expect(rules.filter((r) => r.id === allow.id || r.id === remote.id).every((r) => r.decision === "ask")).toBe(true);
	expect(rules).toContainEqual(block);
	for (const item of ["allow_once", "allow_always", "allow_conversation", "pending"])
		expect((await db.approvals.byRunCall(sample.runId, item))?.status).toBe("cancelled");
	expect(
		(await db.approvals.listWakes()).some((item) => item.toolCallId === "pending" && item.status === "cancelled"),
	).toBe(true);
});

it.each(["app", "peer"])(
	"assigns distinct aliases when two %s connections with one name arrive together",
	async (kind) => {
		const add = (i: number) => {
			const record = { name: "My docs", url: `https://example.org/${i}` };
			return kind === "app"
				? db.createMcpServer({ ...record, transport: "http", command: null, args: [], envEnc: null, agentIds: [] })
				: db.createA2aPeer({
						...record,
						description: "",
						authTokenEnc: null,
						skills: [],
						lastError: null,
						status: "connected",
					});
		};
		const first = await add(0);
		const next = await Promise.all([add(1), add(2)]);
		expect(first.slug).toBe("my_docs");
		expect(new Set(next.map((c) => c.slug))).toEqual(new Set(["my_docs_2", "my_docs_3"]));
		const saved = kind === "app" ? await db.listMcpServersRaw() : await db.listA2aPeersRaw();
		for (const item of [first, ...next]) expect(saved.find((row) => row.id === item.id)?.slug).toBe(item.slug);
	},
);
