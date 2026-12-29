import { randomUUID } from "node:crypto";
import { HttpError } from "@tome/kit/http";
import { parseJson } from "@tome/kit/json";
import type { SqliteDatabase, SqliteExecutor } from "@tome/kit/sqlite";
import {
	readSchema,
	ReportDefinitionSchema,
	ReportSnapshotSchema,
	type ReportSummary,
	type ReportDefinition,
	type ReportDetail,
	type ReportSnapshot,
} from "@tome/shared";

export async function prepareReports(db: SqliteDatabase) {
	await db.exec(`CREATE TABLE IF NOT EXISTS tome_app_reports(
		id TEXT PRIMARY KEY,
		profile_id TEXT NOT NULL REFERENCES tome_app_agents(id) ON DELETE CASCADE,
		definition TEXT NOT NULL,
		revision INTEGER NOT NULL,
		updated INTEGER NOT NULL,
		fingerprint TEXT NOT NULL,
		error TEXT,
		name TEXT NOT NULL COLLATE NOCASE,
		UNIQUE(profile_id, name)
	);
	CREATE TABLE IF NOT EXISTS tome_app_report_history(
		serial INTEGER PRIMARY KEY,
		report TEXT NOT NULL REFERENCES tome_app_reports(id) ON DELETE CASCADE,
		snapshot TEXT NOT NULL
	);
	CREATE INDEX IF NOT EXISTS tome_report_revisions ON tome_app_report_history(report,serial);`);
}
const head = "SELECT id,name,revision,updated,error,json_extract(definition,'$.automatic') AS automatic";
export const latestSnapshot = "(SELECT max(serial) FROM tome_app_report_history WHERE report=tome_app_reports.id)";
export async function reports(db: SqliteExecutor, profileId: string) {
	const rows = await db.all<Omit<ReportSummary, "automatic"> & { automatic: number }>(
		`${head} FROM tome_app_reports WHERE profile_id=? ORDER BY ${latestSnapshot} DESC,id`,
		profileId,
	);
	return rows.map((row) => ({ ...row, automatic: !!row.automatic }));
}
export async function definitionFor(db: SqliteExecutor, id: string) {
	const row = await db.get<{
		definition: string;
		revision: number;
		fingerprint: string;
		updated: number;
		serial: number | null;
		error: string | null;
	}>(
		`SELECT definition,revision,fingerprint,updated,error,${latestSnapshot} AS serial FROM tome_app_reports WHERE id=?`,
		id,
	);
	if (!row) throw new HttpError(404, "Report unavailable.");
	return { ...row, definition: readSchema(ReportDefinitionSchema, parseJson(row.definition)) };
}
export async function reportDetail(db: SqliteExecutor, id: string): Promise<ReportDetail> {
	const { definition, revision, updated, error } = await definitionFor(db, id);
	const entries = await db.all<{ snapshot: string }>(
		"SELECT snapshot FROM tome_app_report_history WHERE report=? ORDER BY serial DESC",
		id,
	);
	const history = entries.map((row) => readSchema(ReportSnapshotSchema, parseJson(row.snapshot)));
	return { id, name: definition.name, automatic: definition.automatic, definition, revision, updated, error, history };
}

const conflict = () => new HttpError(409, "The report changed. Refresh and try again.");
export async function deleteReport(db: SqliteExecutor, id: string, revision: number) {
	if (!(await db.runCounted("DELETE FROM tome_app_reports WHERE id=? AND revision=?", id, revision))) throw conflict();
}

type Write =
	| { kind: "create" }
	| { kind: "edit"; id: string; revision: number }
	| { kind: "run"; id: string; revision: number; serial: number | null };
export async function recordReport(
	db: SqliteDatabase,
	write: Write,
	definition: ReportDefinition,
	fingerprint: string,
	snapshot: ReportSnapshot,
) {
	const { profileId, name, days, contains } = definition;
	const id = write.kind === "create" ? randomUUID() : write.id;
	const revision = write.kind === "create" ? 1 : write.revision + Number(write.kind === "edit");
	return db.transaction(async (tx) => {
		if (
			write.kind !== "run" &&
			(await tx.get("SELECT 1 FROM tome_app_reports WHERE profile_id=? AND name=? AND id<>?", profileId, name, id))
		)
			throw new HttpError(409, "A report with that name already exists.");
		if (write.kind === "create") {
			if (await tx.get("SELECT 1 FROM tome_app_reports LIMIT 1 OFFSET 31"))
				throw new HttpError(409, "Keep up to 32 saved reports. Delete a report to make room.");
			await tx.run(
				"INSERT INTO tome_app_reports(id,profile_id,name,definition,revision,updated,fingerprint) VALUES (?,?,?,?,?,?,?)",
				id,
				profileId,
				name,
				JSON.stringify(definition),
				revision,
				snapshot.at,
				fingerprint,
			);
		} else {
			const sameResult = write.kind === "run" ? `AND ${latestSnapshot} IS ?` : "";
			const changed = await tx.runCounted(
				`UPDATE tome_app_reports SET name=?,definition=?,revision=?,updated=?,fingerprint=?,error=NULL WHERE id=? AND profile_id=? AND revision=? ${sameResult}`,
				name,
				JSON.stringify(definition),
				revision,
				snapshot.at,
				fingerprint,
				id,
				profileId,
				write.revision,
				...(write.kind === "run" ? [write.serial] : []),
			);
			if (!changed) throw conflict();
		}
		const saved: ReportSnapshot = { ...snapshot, revision, filters: { days, contains } };
		await tx.run("INSERT INTO tome_app_report_history(report,snapshot) VALUES(?,?)", id, JSON.stringify(saved));
		await tx.run(
			"DELETE FROM tome_app_report_history WHERE report=? AND serial NOT IN (SELECT serial FROM tome_app_report_history WHERE report=? ORDER BY serial DESC LIMIT 12)",
			id,
			id,
		);
		return reportDetail(tx, id);
	});
}
