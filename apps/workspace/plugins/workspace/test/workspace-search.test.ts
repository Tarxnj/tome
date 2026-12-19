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
		await host.runtime.store.appendEntries(id, [
			{ kind: UserEntry.kind, data: { displayText: visible }, timestamp: 1 },
			...Array.from({ length: 40 }, (_, index) => ({
				kind: UserEntry.kind,
				data: { displayText: "Next item", note: phrase },
				timestamp: index + 2,
			})),
		]);
		await host.runtime.store.appendEntries(id, [
			{
				kind: AssistantEntry.kind,
				timestamp: 50,
				model: [fauxAssistantMessage([fauxText("two"), fauxThinking("private search term"), fauxText("parts")])],
			},
		]);
		const search = async (q: string) => {
			const response = await fetch(`${host.url}/api/search?${new URLSearchParams({ q, limit: "1" })}`, {
				headers: { "x-tome-token": host.token },
			});
			expect(response.status).toBe(200);
			return response.json();
		};
		for (const query of ["release", phrase]) {
			const result = await search(query);
			expect(result.messages).toMatchObject([{ channelId: channel.id, role: "user", snippet: visible }]);
		}
		expect((await search("two parts")).messages).toMatchObject([{ role: "assistant", snippet: "two parts" }]);
		expect((await search("private search term")).messages).toEqual([]);
		expect(await search("thing%_missing")).toEqual({ messages: [] });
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
		expect((await search("pp")).messages[0]).toMatchObject({ role: "note", channelId: channel.id });
		await sql.run("UPDATE tome_app_notebooks SET notes='[]' WHERE id='pad'");
		expect((await search("Copper")).messages).toEqual([]);
		await sql.run("DELETE FROM tome_app_notebooks WHERE id='pad'");
		expect((await search("Ideas")).messages).toEqual([]);
		await db.skills.upsert(
			{ slug: "draft", title: "Draft", summary: "Jasmine", instructions: "secretneedle", agentIds: [] },
			"agent-tome",
		);
		expect((await search("smi")).skills).toMatchObject([{ slug: "draft" }]);
		await runtime.store.appendEntries(conversationId(channel.runtimeConversationId), [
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
		expect((await search("read failed")).messages[0]).toMatchObject({ role: "tool", snippet: "read failed" });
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
		await sql.exec(`DROP TABLE tome_app_history_fts; DROP TABLE tome_app_history;
 DROP INDEX tome_app_channels_profile;
 ALTER TABLE tome_app_channels DROP COLUMN profile_id;
 ALTER TABLE tome_app_agents DROP COLUMN owner_profile;
 ALTER TABLE tome_app_agents DROP COLUMN kind;
 DELETE FROM tome_app_migrations WHERE id=19;`);
		for (let i = 0; i < 2; i++) {
			await host.close();
			host = await open();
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
