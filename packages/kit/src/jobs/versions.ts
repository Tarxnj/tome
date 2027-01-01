import type { Static, TSchema } from "typebox";
import { Clone } from "typebox/value";
import { parseJson, stringifyJson, stringifyOrderedJson } from "../json.ts";
import type { SqliteDatabase, SqliteExecutor } from "../sqlite/database.ts";
import { readJsonSchema } from "../transport/schema.ts";
import type { JobContract } from "./index.ts";
import type { JobRow, JobStatus } from "./store.ts";

/** Convert the fields that changed. Unmapped values must still pass the new schema. */
export type JobUpgrade<Before extends JobContract, After extends JobContract> = {
	readonly [K in "request" | "result" | "progress" | "input"]?: (value: Static<Before[K]>) => Static<After[K]>;
};

export interface JobVersionCount {
	readonly version: number;
	readonly status: JobStatus;
	readonly count: number;
}

export function captureJobContract<C extends JobContract>(source: C): Pick<C, keyof JobContract> {
	const { name, version, request, result, progress, input } = source;
	return Clone({ name, version, request, result, progress, input });
}

export async function checkJobContract(sql: SqliteExecutor, scope: string, contract: JobContract, readOnly = false) {
	const { name, version, request, result, progress, input } = contract;
	const definition = stringifyOrderedJson(structuredClone({ request, result, progress, input }));
	const key = [scope, name, version];
	if (readOnly) {
		if (!(await sql.get("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='tome_job_contracts'"))) return;
	} else {
		await sql.run(
			"INSERT INTO tome_job_contracts(scope,queue,version,definition) VALUES(?,?,?,?) ON CONFLICT DO NOTHING",
			...key,
			definition,
		);
	}
	const stored = await sql.get<{ definition: string }>(
		"SELECT definition FROM tome_job_contracts WHERE scope=? AND queue=? AND version=?",
		...key,
	);
	if (stored && stored.definition !== definition) throw new Error("Job schema changed without a new version.");
	if (!stored && !readOnly) throw new Error("Could not save job schema.");
}

function transfer<S extends TSchema>(
	from: S,
	to: TSchema,
	convert: ((value: Static<S>) => unknown) | undefined,
	body: string,
) {
	const value = readJsonSchema(from, parseJson(body));
	return stringifyJson(readJsonSchema(to, convert ? convert(value) : value));
}

export function versionedJobs<C extends JobContract>(
	db: SqliteDatabase,
	scope: string,
	current: Pick<C, keyof JobContract>,
) {
	const where = "scope=? AND queue=? AND version=?";
	const name = current.name;
	return {
		versions: () =>
			db.all<JobVersionCount>(
				"SELECT version,status,COUNT(*) AS count FROM tome_spine_jobs WHERE scope=? AND queue=? GROUP BY version,status ORDER BY version,status",
				scope,
				name,
			),
		async upgradeFrom<P extends JobContract>(source: P, converters: JobUpgrade<P, C> = {}) {
			if (db.readOnly) throw new Error("Cannot upgrade jobs on a read-only queue.");
			const previous = captureJobContract(source);
			const { request: mapRequest, progress: mapProgress, result: mapResult, input: mapInput } = converters;
			if (
				previous.name !== name ||
				!Number.isSafeInteger(previous.version) ||
				previous.version < 1 ||
				previous.version >= current.version
			)
				throw new Error("Supply an older version of the same job.");
			const key = [scope, name, previous.version];
			return db.transaction(async (tx) => {
				await checkJobContract(tx, scope, previous);
				if (await tx.get(`SELECT 1 FROM tome_spine_jobs WHERE ${where} AND status='running' LIMIT 1`, ...key))
					throw new Error("Recover expired leases and stop running jobs before upgrading.");
				let changed = 0;
				while (true) {
					const rows = await tx.all<JobRow>(
						`SELECT * FROM tome_spine_jobs WHERE ${where} ORDER BY id LIMIT 100`,
						...key,
					);
					if (!rows.length) return changed;
					for (const row of rows) {
						if (row.status === "completed" && row.output === null) throw new Error("Missing job result.");
						const request = transfer<P["request"]>(previous.request, current.request, mapRequest, row.request);
						const progress =
							row.progress === null
								? null
								: transfer<P["progress"]>(previous.progress, current.progress, mapProgress, row.progress);
						const result =
							row.output === null
								? null
								: transfer<P["result"]>(previous.result, current.result, mapResult, row.output);
						const inputs = await tx.all<{ seq: number; body: string }>(
							"SELECT seq,body FROM tome_spine_job_input WHERE scope=? AND queue=? AND id=? ORDER BY seq",
							scope,
							name,
							row.id,
						);
						for (const { seq, body } of inputs) {
							const next = transfer<P["input"]>(previous.input, current.input, mapInput, body);
							if (
								next !== body &&
								(await tx.runCounted("UPDATE tome_spine_job_input SET body=? WHERE seq=?", next, seq)) !== 1
							)
								throw new Error("Could not upgrade job input.");
						}
						if (
							(await tx.runCounted(
								`UPDATE tome_spine_jobs SET request=?,progress=?,output=?,version=? WHERE ${where} AND id=?`,
								request,
								progress,
								result,
								current.version,
								...key,
								row.id,
							)) !== 1
						)
							throw new Error("Could not upgrade job.");
						changed++;
					}
				}
			});
		},
	};
}
