import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fauxAssistantMessage, fauxText, fauxThinking } from "@tome/ai";
import { AssistantEntry, ToolResultEntry, UserEntry, conversationId } from "@tome/agent";
import { expect, it } from "vitest";
import { createTomeServer } from "../../../src/http/http-server.js";

it("finds visible chat text beyond newer metadata matches and searches for literal punctuation", async () => {
	const dir = mkdtempSync(join(tmpdir(), "tome-search-"));
	const host = await createTomeServer({ dataDir: dir, port: 0, useLock: false, webDistDir: null });
	try {
		const channel = await host.runtime.createChannel({ agentId: "agent-tome" });
		const phrase = 'release "50%_done"';
		const visible = `We marked the ${phrase} today`;
		const id = conversationId(channel.runtimeConversationId);
		const [user] = await host.runtime.store.appendEntries(id, [
			{ kind: UserEntry.kind, data: { displayText: visible }, timestamp: 1 },
			...Array.from({ length: 40 }, (_, index) => ({
				kind: UserEntry.kind,
				data: { displayText: "Next item", note: phrase },
				timestamp: index + 2,
			})),
		]);
		const [answer] = await host.runtime.store.appendEntries(id, [
			{
				kind: AssistantEntry.kind,
				timestamp: 50,
				model: [fauxAssistantMessage([fauxText("two"), fauxThinking("private search term"), fauxText("parts")])],
			},
		]);
		const search = async (q: string, status = 200) => {
			const response = await fetch(`${host.url}/api/search?${new URLSearchParams({ q, limit: "1" })}`, {
				headers: { "x-tome-token": host.token },
			});
			expect(response.status).toBe(status);
			return response.json();
		};
		if (!user || !answer) throw new Error("Missing chat history");
		for (const query of ["release", phrase, "%", "_", "%_"]) {
			const result = await search(query);
			expect(result.messages).toMatchObject([
				{ channelId: channel.id, entryId: user.id, role: "user", snippet: visible },
			]);
		}
		expect((await search("two parts")).messages).toMatchObject([
			{ role: "assistant", entryId: answer.id, snippet: "two parts" },
		]);
		expect((await search("private search term")).messages).toEqual([]);
		await host.runtime.store.appendEntries(id, [
			{
				kind: "workspace.user",
				data: {
					displayText: "From a transferred chat",
					turns: [{ role: "user", content: "From a transferred chat", createdAt: "2025-02-05T00:00:00.000Z" }],
				},
			},
		]);
		const transferred = (await search("transferred chat")).messages[0];
		expect(transferred).toMatchObject({ channelId: channel.id });
		expect(transferred).not.toHaveProperty("entryId");
		expect(await search("thing%_missing")).toEqual({ messages: [] });
		const longest = "🧭".repeat(512);
		await host.runtime.store.appendEntries(id, [{ kind: UserEntry.kind, data: { displayText: longest } }]);
		expect((await host.db.searchGlobal(longest)).messages).toHaveLength(1);
		expect((await search(longest)).messages).toMatchObject([{ channelId: channel.id }]);
		await search(`${longest}x`, 400);
	} finally {
		await host.close();
		rmSync(dir, { recursive: true, force: true });
	}
});

it("indexes notes, skill descriptions and tool outcomes in the same transaction, without exposing tool payloads", async () => {
	const dir = mkdtempSync(join(tmpdir(), "tome-index-"));
	const host = await createTomeServer({ dataDir: dir, port: 0, useLock: false, webDistDir: null });
	try {
		const { db, runtime } = host;
		const channel = await runtime.createChannel({ agentId: "agent-tome" });
		const sql = db.sqlite;
		const search = (text: string) => db.searchGlobal(text);
		await sql.run(
			"INSERT INTO tome_app_notebooks VALUES('pad',?,'Ideas',1,'private',?)",
			channel.id,
			JSON.stringify([{ text: "Copper coin" }]),
		);
		const note = (await search("pp")).messages[0];
		expect(note).toMatchObject({ role: "note", channelId: channel.id });
		expect(note).not.toHaveProperty("entryId");
		await sql.run("UPDATE tome_app_notebooks SET notes='[]' WHERE id='pad'");
		expect((await search("Copper")).messages).toEqual([]);
		await sql.run("DELETE FROM tome_app_notebooks WHERE id='pad'");
		expect((await search("Ideas")).messages).toEqual([]);
		await db.skills.upsert(
			{ slug: "draft", title: "Draft", summary: "Jasmine", instructions: "secretneedle", agentIds: [] },
			"agent-tome",
		);
		expect((await search("smi")).skills).toMatchObject([{ slug: "draft" }]);
		const [result] = await runtime.store.appendEntries(conversationId(channel.runtimeConversationId), [
			{
				kind: ToolResultEntry.kind,
				timestamp: 32,
				model: [
					{
						role: "toolResult",
						toolCallId: "tool",
						toolName: "read",
						content: [{ type: "text", text: "secretneedle" }],
						isError: true,
						timestamp: 32,
					},
				],
			},
		]);
		if (!result) throw new Error("Missing tool result");
		expect((await search("read failed")).messages[0]).toMatchObject({
			role: "tool",
			snippet: "read failed",
			entryId: result.id,
		});
		expect(await search("secretneedle")).toEqual({ messages: [] });
		await expect(
			sql.transaction(async (tx) => {
				await tx.run("DELETE FROM tome_app_skills");
				throw new Error("rollback");
			}),
		).rejects.toThrow("rollback");
		expect((await search("jasmine")).skills?.length).toBe(1);
		await sql.run("DELETE FROM tome_app_skills");
		expect(await search("jasmine")).toEqual({ messages: [] });
	} finally {
		await host.close();
		rmSync(dir, { recursive: true, force: true });
	}
});

it("keeps the search index limited to chats in the workspace, including a late write and a reattached history", async () => {
	const dataDir = mkdtempSync(join(tmpdir(), "tome-search-scope-"));
	const open = () => createTomeServer({ dataDir, port: 0, useLock: false, webDistDir: null });
	let host = await open();
	try {
		const project = await host.db.createProject({ name: "Sketch", projectMachine: "" });
		const chat = await host.runtime.createChannel({ agentId: project.id });
		const kept = await host.runtime.createChannel({ agentId: "agent-tome" });
		const append = (id: number, text: string) =>
			host.runtime.store.appendEntries(conversationId(id), [
				{ kind: UserEntry.kind, timestamp: 1, data: { displayText: text } },
			]);
		const indexed = async () => {
			const rows = await host.db.sqlite.all<{ body: string }>(
				"SELECT body FROM tome_app_history_fts WHERE tome_app_history_fts MATCH 'palette' ORDER BY body",
			);
			return rows.map((row) => row.body);
		};
		await append(chat.runtimeConversationId, "palette blue");
		await append(kept.runtimeConversationId, "palette green");
		expect(await indexed()).toEqual(["palette blue", "palette green"]);
		await host.runtime.deleteChannel(chat.id);
		expect(await indexed()).toEqual(["palette green"]);
		await append(chat.runtimeConversationId, "palette red");
		await host.db.sqlite.exec("DROP TRIGGER tome_app_history_add");
		await host.close();
		host = await open();
		expect(await indexed()).toEqual(["palette green"]);
		await host.db.createChannel({
			agentId: project.id,
			name: "Branch",
			runtimeConversationId: chat.runtimeConversationId,
		});
		expect(await indexed()).toEqual(["palette blue", "palette green", "palette red"]);
		await host.db.deleteAgent(project.id);
		expect(await indexed()).toEqual(["palette green"]);
		await host.db.sqlite.exec(
			"INSERT INTO tome_app_history_fts(tome_app_history_fts,rank) VALUES('integrity-check',1)",
		);
	} finally {
		await host.close();
		rmSync(dataDir, { recursive: true, force: true });
	}
});

it("backfills existing project chats once when upgrading a workspace without profiles or a search index", async () => {
	const dataDir = mkdtempSync(join(tmpdir(), "tome-upgrade-"));
	const open = () => createTomeServer({ dataDir, port: 0, useLock: false, webDistDir: null });
	let host = await open();
	try {
		const project = await host.db.createProject({ name: "Older folder", projectMachine: "" });
		const chat = await host.runtime.createChannel({ agentId: project.id });
		await host.runtime.store.appendEntries(conversationId(chat.runtimeConversationId), [
			{ kind: UserEntry.kind, timestamp: 1, data: { displayText: "Sapphire original" } },
		]);
		const sql = host.db.sqlite;
		for (const name of ["tome_entries", "tome_app_skills", "tome_app_notebooks"]) {
			await sql.exec(`DROP TRIGGER ${name}_search_update; DROP TRIGGER ${name}_search_insert;
 DROP TRIGGER ${name}_search_delete; DROP VIEW ${name}_search;`);
		}
		await sql.exec(`DROP TRIGGER tome_app_channels_search_insert; DROP TABLE tome_app_history_fts; DROP TABLE tome_app_history;
 DROP INDEX tome_app_channels_profile;
 ALTER TABLE tome_app_channels DROP COLUMN profile_id;
 ALTER TABLE tome_app_agents DROP COLUMN owner_profile;
 ALTER TABLE tome_app_agents DROP COLUMN kind;
 DROP TABLE tome_app_withdrawals;
 DELETE FROM tome_app_migrations WHERE id>=19;`);
		for (let i = 0; i < 2; i++) {
			await host.close();
			host = await open();
			expect(
				await host.db.sqlite.all("SELECT name FROM tome_app_migrations WHERE id IN (19,20) ORDER BY id"),
			).toEqual([{ name: "profiles" }, { name: "withdrawals" }]);
			expect((await host.runtime.getChannelDetail(chat.id))?.messages[0]?.content).toBe("Sapphire original");
			expect(await host.db.getChannel(chat.id)).toMatchObject({
				profileId: "agent-tome",
				projectId: project.id,
			});
			expect((await host.db.searchGlobal("pphir", 10, "agent-tome")).messages).toMatchObject([
				{ channelId: chat.id, snippet: "Sapphire original" },
			]);
		}
	} finally {
		await host.close();
		rmSync(dataDir, { recursive: true, force: true });
	}
});

it("reindexes older chat text for accented substring search and preserves the original spelling in context", async () => {
	const dataDir = mkdtempSync(join(tmpdir(), "tome-accent-"));
	const open = () => createTomeServer({ dataDir, port: 0, useLock: false, webDistDir: null });
	let host = await open();
	try {
		const channel = await host.runtime.createChannel({ agentId: "agent-tome" });
		const id = conversationId(channel.runtimeConversationId);
		await host.runtime.store.appendEntries(id, [
			{ kind: UserEntry.kind, timestamp: 1, data: { displayText: `${"été ".repeat(65)}Visit Montréal this fall` } },
		]);
		await host.db.sqlite.exec(`DROP TABLE tome_app_history_fts;
CREATE VIRTUAL TABLE tome_app_history_fts USING fts5(body,content='tome_app_history',content_rowid='id',tokenize='trigram');
INSERT INTO tome_app_history_fts(tome_app_history_fts) VALUES('rebuild');`);
		expect((await host.db.searchGlobal("montreal")).messages).toEqual([]);
		await host.close();
		host = await open();
		const found = await host.db.searchGlobal("MONTREAL");
		expect(found.messages).toMatchObject([
			{ channelId: channel.id, snippet: expect.stringContaining("Visit Montréal this fall") },
		]);
		await host.runtime.store.appendEntries(id, [
			{ kind: UserEntry.kind, timestamp: 2, data: { displayText: "Montre\u0301al by bike" } },
			{ kind: UserEntry.kind, timestamp: 3, data: { displayText: "Montreal in winter" } },
		]);
		expect((await host.db.searchGlobal("ntréa")).messages).toHaveLength(3);
		expect((await host.db.searchGlobal("montreal by")).messages).toMatchObject([
			{ snippet: "Montre\u0301al by bike" },
		]);
		expect((await host.db.searchGlobal('montreal" OR *')).messages).toEqual([]);
		const prefix = "e\u0301".repeat(175);
		await host.runtime.store.appendEntries(id, [
			{ kind: UserEntry.kind, timestamp: 4, data: { displayText: `${prefix}français today` } },
			{ kind: UserEntry.kind, timestamp: 5, data: { displayText: `${"🌒".repeat(50)}Friday${"🌔".repeat(100)}` } },
			{ kind: UserEntry.kind, timestamp: 6, data: { displayText: "e\u0301cole" } },
			{ kind: UserEntry.kind, timestamp: 7, data: { displayText: `${"İ".repeat(180)} hotel today` } },
		]);
		expect((await host.db.searchGlobal("e\u0301c")).messages).toMatchObject([{ snippet: "e\u0301cole" }]);
		expect((await host.db.searchGlobal("HOTEL")).messages[0]?.snippet).toContain("hotel today");
		expect((await host.db.searchGlobal("francais")).messages[0]?.snippet).toContain("français today");
		expect((await host.db.searchGlobal("friday")).messages[0]?.snippet).toBe(
			`…${"🌒".repeat(22)}Friday${"🌔".repeat(64)}…`,
		);
	} finally {
		await host.close();
		rmSync(dataDir, { recursive: true, force: true });
	}
});

it("replaces stale indexed model text with visible messages when an existing workspace reopens", async () => {
	const dataDir = mkdtempSync(join(tmpdir(), "tome-projection-"));
	const open = () => createTomeServer({ dataDir, port: 0, useLock: false, webDistDir: null });
	let host = await open();
	try {
		const chat = await host.runtime.createChannel({ agentId: "agent-tome" });
		const id = conversationId(chat.runtimeConversationId);
		await host.db.sqlite.exec(`DROP VIEW tome_entries_search;
 CREATE VIEW tome_entries_search AS SELECT id, conversation_id AS conversation, timestamp, 'user' AS role,
 json_extract(model_json,'$[0].content') AS body FROM tome_entries WHERE kind='workspace.user';`);
		await host.runtime.store.appendEntries(id, [
			{
				kind: "workspace.user",
				timestamp: 1,
				data: { displayText: "", skillSlug: "compose" },
				model: [{ role: "user", content: "Old expanded instructions", timestamp: 1 }],
			},
		]);
		expect((await host.db.searchGlobal("expanded")).messages).toHaveLength(1);
		await host.close();
		host = await open();
		expect((await host.db.searchGlobal("expanded")).messages).toEqual([]);
		expect((await host.db.searchGlobal("/compose")).messages).toMatchObject([
			{ channelId: chat.id, snippet: "/compose" },
		]);
		await host.runtime.store.appendEntries(id, [{ kind: UserEntry.kind, data: { displayText: "New visible line" } }]);
		expect((await host.db.searchGlobal("New visible")).messages).toHaveLength(1);
	} finally {
		await host.close();
		rmSync(dataDir, { recursive: true, force: true });
	}
});

it.each([
	["a missing update trigger", "DROP TRIGGER tome_app_skills_search_update"],
	[
		"an obsolete trigger",
		"DROP TRIGGER tome_app_skills_search_update; CREATE TRIGGER tome_app_skills_search_update AFTER UPDATE ON tome_app_skills BEGIN SELECT 1; END",
	],
	[
		"a stale skill view",
		"DROP VIEW tome_app_skills_search; CREATE VIEW tome_app_skills_search AS SELECT slug AS id, NULL AS conversation, 0 AS timestamp, 'skill' AS role, title AS body FROM tome_app_skills",
	],
	["a missing full-text trigger", "DROP TRIGGER tome_app_history_add"],
])("repairs %s on reopen without rebuilding healthy indexes", async (_reason, damage) => {
	const dataDir = mkdtempSync(join(tmpdir(), "tome-index-repair-"));
	const open = () => createTomeServer({ dataDir, port: 0, useLock: false, webDistDir: null });
	let host = await open();
	try {
		await host.db.skills.upsert(
			{ slug: "sample", title: "Report", summary: "January", instructions: "private", agentIds: [] },
			"agent-tome",
		);
		await host.db.sqlite.exec(damage);
		await host.db.sqlite.run("UPDATE tome_app_skills SET summary='February' WHERE slug='sample'");
		expect(await host.db.searchGlobal("February")).toEqual({ messages: [] });
		await host.close();
		host = await open();
		expect((await host.db.searchGlobal("February")).skills).toMatchObject([{ slug: "sample" }]);
		await host.db.sqlite.run("UPDATE tome_app_skills SET summary='March' WHERE slug='sample'");
		expect(await host.db.searchGlobal("February")).toEqual({ messages: [] });
		expect((await host.db.searchGlobal("March")).skills).toMatchObject([{ slug: "sample" }]);
		await host.db.sqlite.exec(
			"INSERT INTO tome_app_history_fts(tome_app_history_fts,rank) VALUES('integrity-check',1)",
		);
		const version = () => host.db.sqlite.get("PRAGMA schema_version");
		const healthy = await version();
		await host.close();
		host = await open();
		expect(await version()).toEqual(healthy);
	} finally {
		await host.close();
		rmSync(dataDir, { recursive: true, force: true });
	}
});
