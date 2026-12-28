import { AssistantEntry, ToolResultEntry, UserEntry } from "@tome/agent";
import type { SqliteDatabase } from "@tome/spine/sqlite";

const messages = `WITH entries AS (
 SELECT id,conversation_id,timestamp,kind,
 CASE WHEN json_valid(data_json) THEN data_json END AS data,
 CASE WHEN json_valid(model_json) THEN model_json END AS model
 FROM tome_entries WHERE kind IN ('${UserEntry.kind}','workspace.user','${AssistantEntry.kind}','${ToolResultEntry.kind}')
 AND EXISTS (SELECT 1 FROM tome_app_channels WHERE runtime_conversation_id=tome_entries.conversation_id)
)
SELECT id,conversation_id AS conversation,timestamp,
 CASE kind WHEN '${ToolResultEntry.kind}' THEN 'tool' WHEN '${AssistantEntry.kind}' THEN 'assistant' ELSE 'user' END AS role,
 CASE
 WHEN kind='${ToolResultEntry.kind}' THEN CASE WHEN json_type(model,'$[0].toolName')='text'
 THEN substr(json_extract(model,'$[0].toolName'),1,128) || CASE WHEN json_extract(model,'$[0].isError') THEN ' failed' ELSE ' completed' END END
 WHEN kind<>'${AssistantEntry.kind}' AND json_type(data,'$.displayText')='text' THEN concat_ws(' ',
 CASE WHEN json_type(data,'$.skillSlug')='text' THEN '/' || nullif(json_extract(data,'$.skillSlug'),'') END,
 CASE WHEN json_type(data,'$.attachments')='array' THEN (
 SELECT group_concat(json_extract(value,'$.filename'),' ' ORDER BY key) FROM json_each(data,'$.attachments')
 WHERE type='object' AND json_type(value,'$.filename')='text') END,
 nullif(json_extract(data,'$.displayText'),''))
 WHEN json_type(model,'$[0].content')='text' THEN json_extract(model,'$[0].content')
 WHEN json_type(model,'$[0].content')='array' THEN (
 SELECT group_concat(CASE WHEN part.type='object' THEN
 CASE WHEN json_extract(part.value,'$.type')='text' AND json_type(part.value,'$.text')='text'
 THEN json_extract(part.value,'$.text') END END,' ' ORDER BY CAST(part.key AS INTEGER))
 FROM json_each(model,'$[0].content') AS part)
 END AS body FROM entries`;

const notes = `SELECT n.id,c.runtime_conversation_id AS conversation,0 AS timestamp,'note' AS role,
 n.title || coalesce((SELECT ' ' || group_concat(CASE WHEN type='object' THEN json_extract(value,'$.text') END,' ')
 FROM json_each(CASE WHEN json_valid(n.notes) THEN n.notes END)),'') AS body
 FROM tome_app_notebooks n JOIN tome_app_channels c ON c.id=n.channel`;

const skills = `SELECT slug AS id,NULL AS conversation,0 AS timestamp,'skill' AS role,
 '/' || slug || ' ' || title || ' ' || summary AS body FROM tome_app_skills`;

function source(table: string, key: string, projection: string) {
	const view = `${table}_search`;
	const insert = `INSERT INTO tome_app_history(source,ref,conversation,stamp,role,body)
 SELECT '${table}',id,conversation,timestamp,role,body FROM ${view} WHERE body IS NOT NULL AND body<>''`;
	const remove = `DELETE FROM tome_app_history WHERE source='${table}' AND ref=old.${key};`;
	return {
		clear: [
			`DROP TRIGGER IF EXISTS ${view}_insert`,
			`DROP TRIGGER IF EXISTS ${view}_delete`,
			`DROP TRIGGER IF EXISTS ${view}_update`,
			`DROP VIEW IF EXISTS ${view}`,
		],
		schema: [
			`CREATE VIEW ${view} AS ${projection}`,
			`CREATE TRIGGER ${view}_insert AFTER INSERT ON ${table} BEGIN ${insert} AND id=new.${key}; END`,
			`CREATE TRIGGER ${view}_delete AFTER DELETE ON ${table} BEGIN ${remove} END`,
			`CREATE TRIGGER ${view}_update AFTER UPDATE ON ${table} BEGIN ${remove} ${insert} AND id=new.${key}; END`,
		],
		insert,
	};
}

const entries = source("tome_entries", "id", messages);
const sources = [entries, source("tome_app_notebooks", "id", notes), source("tome_app_skills", "slug", skills)];
const history = [
	`CREATE TABLE tome_app_history(
 id INTEGER PRIMARY KEY,source TEXT NOT NULL,ref TEXT NOT NULL,
 conversation INTEGER REFERENCES tome_app_channels(runtime_conversation_id) ON DELETE CASCADE,
 stamp INTEGER NOT NULL,role TEXT NOT NULL,body TEXT NOT NULL, UNIQUE(source,ref)
 )`,
	"CREATE INDEX tome_app_history_channel ON tome_app_history(conversation)",
	...sources.flatMap((source) => source.schema),
	// A fork can bind a new channel to an already populated conversation.
	`CREATE TRIGGER tome_app_channels_search_insert AFTER INSERT ON tome_app_channels BEGIN
 ${entries.insert} AND conversation=new.runtime_conversation_id; END`,
];
const fullText = [
	`CREATE TRIGGER tome_app_history_add AFTER INSERT ON tome_app_history BEGIN
 INSERT INTO tome_app_history_fts(rowid,body) VALUES(new.id,new.body); END`,
	`CREATE TRIGGER tome_app_history_remove AFTER DELETE ON tome_app_history BEGIN
 INSERT INTO tome_app_history_fts(tome_app_history_fts,rowid,body) VALUES('delete',old.id,old.body); END`,
	`CREATE VIRTUAL TABLE tome_app_history_fts USING fts5(body,content='tome_app_history',content_rowid='id',tokenize='trigram remove_diacritics 1')`,
];

export async function initializeHistory(db: SqliteDatabase) {
	await db.transaction(async (tx) => {
		await tx.exec(`CREATE INDEX IF NOT EXISTS tome_app_answer_entries
			ON tome_submissions(json_extract(settlement_json, '$.answerEntryId'), conversation_id)
			WHERE status = 'done' AND type = 'input' AND json_valid(settlement_json)`);
		const rows = await tx.all<{ sql: string }>(`SELECT sql FROM sqlite_schema
 WHERE name GLOB 'tome_*_search*' OR name GLOB 'tome_app_history*'`);
		const existing = new Set(rows.map((row) => row.sql));
		if ([...history, ...fullText].every((sql) => existing.has(sql))) return;
		await tx.exec(
			[
				"DROP TRIGGER IF EXISTS tome_app_channels_search_insert",
				...sources.flatMap((source) => source.clear),
				"DROP TABLE IF EXISTS tome_app_history_fts",
				"DROP TABLE IF EXISTS tome_app_history",
				...history,
				...sources.map((source) => source.insert),
				...fullText,
				"INSERT INTO tome_app_history_fts(tome_app_history_fts) VALUES('rebuild')",
			].join(";\n"),
		);
	});
}
