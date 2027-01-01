import type { SqliteDatabase, SqliteExecutor } from "../sqlite/database.ts";
import { randomUUID } from "../platform.ts";

import { checkJobContract } from "./versions.ts";
import type { JobContract, JobOptions } from "./index.ts";

export type JobStatus = "queued" | "running" | "completed" | "failed" | "cancelled" | "interrupted";
export interface JobRow {
	id: string;
	status: JobStatus;
	attempt: number;
	request: string;
	progress: string | null;
	output: string | null;
	created: number;
	updated: number;
}
interface Lease {
	id: string;
	owner: string;
}
interface Settings {
	scope: string;
	name: string;
	version: number;
	concurrency: number;
	leaseMs: number;
	now(): number;
	onInterrupt: NonNullable<JobOptions["onInterrupt"]>;
}

export async function prepareJobs(db: SqliteDatabase, scope: string, contract: JobContract) {
	await db.transaction(async (tx) => {
		await tx.exec(`CREATE TABLE IF NOT EXISTS tome_job_contracts (
  scope TEXT NOT NULL, queue TEXT NOT NULL, version INTEGER NOT NULL, definition TEXT NOT NULL,
  PRIMARY KEY(scope,queue,version)
 ) STRICT`);
		await checkJobContract(tx, scope, contract);
		await tx.exec(`CREATE TABLE IF NOT EXISTS tome_spine_jobs (
  scope TEXT NOT NULL, queue TEXT NOT NULL, version INTEGER NOT NULL, id TEXT NOT NULL,
  request TEXT NOT NULL,status TEXT NOT NULL,attempt INTEGER NOT NULL DEFAULT 0,owner TEXT,expires INTEGER,
  created INTEGER NOT NULL,updated INTEGER NOT NULL,progress TEXT,output TEXT,
  PRIMARY KEY(scope,queue,id)
 ) STRICT`);
		await tx.exec("CREATE INDEX IF NOT EXISTS tome_spine_job_order ON tome_spine_jobs(scope,queue,status,created)");
		await tx.exec(`CREATE TABLE IF NOT EXISTS tome_spine_job_input (
  seq INTEGER PRIMARY KEY,scope TEXT NOT NULL,queue TEXT NOT NULL,id TEXT NOT NULL,body TEXT NOT NULL
 ) STRICT`);
		await tx.exec("CREATE INDEX IF NOT EXISTS tome_spine_job_mailbox ON tome_spine_job_input(scope,queue,id,seq)");
	});
}

const scopeKey = "scope=? AND queue=?";
const key = `${scopeKey} AND version=? AND id=?`;
const leased = `${key} AND status='running' AND owner=? AND expires>?`;
export function jobStore(db: SqliteDatabase, options: Settings) {
	const { now, leaseMs, concurrency } = options;
	const scope = [options.scope, options.name];
	const version = [...scope, options.version];
	const find = (id: string) => [...version, id];
	const stamp = (lease: Lease) => [...find(lease.id), lease.owner, now()];
	function workerTransaction<T>(signal: AbortSignal | undefined, run: (tx: SqliteExecutor) => Promise<T>) {
		return db.transaction(async (tx) => {
			signal?.throwIfAborted();
			const result = await run(tx);
			signal?.throwIfAborted();
			return result;
		});
	}
	const clear = (tx: SqliteExecutor, id: string) =>
		tx.run(`DELETE FROM tome_spine_job_input WHERE ${scopeKey} AND id=?`, ...scope, id);
	const expire = async (tx: SqliteExecutor) => {
		const time = now();
		const expired = await tx.runCounted(
			`UPDATE tome_spine_jobs SET status='interrupted',updated=?,owner=NULL,expires=NULL WHERE ${scopeKey} AND status='running' AND expires<=?`,
			time,
			...scope,
			time,
		);
		const policy = options.onInterrupt;
		const where = `${scopeKey} AND version=? AND status='interrupted'`;
		if (policy === "cancel") {
			const cancelled = await tx.runCounted(
				`UPDATE tome_spine_jobs SET status='cancelled',updated=? WHERE ${where}`,
				time,
				...version,
			);
			if (cancelled)
				await tx.run(
					`DELETE FROM tome_spine_job_input WHERE ${scopeKey} AND id IN (
					SELECT id FROM tome_spine_jobs WHERE ${scopeKey} AND version=? AND status='cancelled' AND updated=?
				)`,
					...scope,
					...version,
					time,
				);
		} else if (policy !== "review") {
			await tx.run(
				`UPDATE tome_spine_jobs SET status='queued',progress=NULL,updated=? WHERE ${where} AND attempt<?`,
				time,
				...version,
				policy.maxAttempts,
			);
		}
		return expired;
	};
	return {
		get: (id: string) => db.get<JobRow>(`SELECT * FROM tome_spine_jobs WHERE ${key}`, ...find(id)),
		list: (limit: number) =>
			db.all<JobRow>(
				`SELECT * FROM tome_spine_jobs WHERE ${scopeKey} AND version=? ORDER BY updated DESC,rowid DESC LIMIT +?`,
				...version,
				limit,
			),
		async insert(tx: SqliteExecutor, id: string, request: string) {
			const inserted = await tx.runCounted(
				"INSERT INTO tome_spine_jobs(scope,queue,version,id,request,created,updated,status) VALUES (?,?,?,?,?,?,?,'queued') ON CONFLICT DO NOTHING",
				...find(id),
				request,
				now(),
				now(),
			);
			if (inserted) return;
			return (
				(await tx.get<JobRow>(`SELECT request FROM tome_spine_jobs WHERE ${key}`, ...find(id)))?.request ?? null
			);
		},
		recover: () => db.transaction(expire),
		claim: (signal?: AbortSignal) =>
			workerTransaction(signal, async (tx) => {
				await expire(tx);
				const active = await tx.get<{ n: number }>(
					`SELECT COUNT(*) n FROM tome_spine_jobs WHERE ${scopeKey} AND status='running'`,
					...scope,
				);
				if (!active || active.n >= concurrency) return;
				const row = await tx.get<JobRow>(
					`SELECT * FROM tome_spine_jobs WHERE ${scopeKey} AND version=? AND status='queued' ORDER BY created,rowid LIMIT 1`,
					...version,
				);
				if (!row) return;
				const owner = randomUUID();
				const claimed = await tx.runCounted(
					`UPDATE tome_spine_jobs SET status='running',attempt=attempt+1,owner=?,expires=?,updated=? WHERE ${key} AND status='queued'`,
					owner,
					now() + leaseMs,
					now(),
					...find(row.id),
				);
				return claimed ? { id: row.id, attempt: row.attempt + 1, request: row.request, owner } : undefined;
			}),
		renew: (lease: Lease) =>
			db.transaction((tx) =>
				tx.runCounted(`UPDATE tome_spine_jobs SET expires=? WHERE ${leased}`, now() + leaseMs, ...stamp(lease)),
			),
		report: (lease: Lease, value: string, signal: AbortSignal) =>
			workerTransaction(signal, (tx) =>
				tx.runCounted(
					`UPDATE tome_spine_jobs SET progress=?,updated=? WHERE ${leased}`,
					value,
					now(),
					...stamp(lease),
				),
			),
		async finish(
			lease: Lease,
			status: "completed" | "failed" | "interrupted",
			output: string | null,
			apply?: (tx: SqliteExecutor) => Promise<void>,
		) {
			return db.transaction(async (tx) => {
				if (
					!(await tx.runCounted(
						`UPDATE tome_spine_jobs SET status=?,output=?,owner=NULL,expires=NULL,updated=? WHERE ${leased}`,
						status,
						output,
						now(),
						...stamp(lease),
					))
				)
					return false;
				if (status === "completed") await clear(tx, lease.id);
				await apply?.(tx);
				return true;
			});
		},
		cancel: (id: string) =>
			db.transaction(async (tx) => {
				const changed = await tx.runCounted(
					`UPDATE tome_spine_jobs SET status='cancelled',updated=?,owner=NULL,expires=NULL WHERE ${key} AND status IN ('queued','running','interrupted')`,
					now(),
					...find(id),
				);
				if (changed) await clear(tx, id);
				return !!changed;
			}),
		retry: async (id: string) =>
			!!(await db.runCounted(
				`UPDATE tome_spine_jobs SET status='queued',progress=NULL,updated=? WHERE ${key} AND status IN ('failed','interrupted')`,
				now(),
				...find(id),
			)),
		send: (id: string, body: string) =>
			db.transaction(async (tx) => {
				const accepting = await tx.get(
					`SELECT 1 FROM tome_spine_jobs WHERE ${key} AND status IN ('queued','running')`,
					...find(id),
				);
				if (!accepting) throw new Error("Job is not accepting input.");
				if (
					!(await tx.runCounted(
						"INSERT INTO tome_spine_job_input(scope,queue,id,body) VALUES(?,?,?,?)",
						...scope,
						id,
						body,
					))
				)
					throw new Error("Could not save job input.");
			}),
		take: <T>(lease: Lease, decode: (body: string) => T, signal: AbortSignal) =>
			workerTransaction(signal, async (tx) => {
				if (!(await tx.get(`SELECT 1 FROM tome_spine_jobs WHERE ${leased}`, ...stamp(lease)))) return null;
				const entry = await tx.get<{ seq: number; body: string }>(
					`SELECT seq,body FROM tome_spine_job_input WHERE ${scopeKey} AND id=? ORDER BY seq LIMIT 1`,
					...scope,
					lease.id,
				);
				if (!entry) return;
				const value = decode(entry.body);
				if (!(await tx.runCounted("DELETE FROM tome_spine_job_input WHERE seq=?", entry.seq)))
					throw new Error("Could not consume job input.");
				return { value };
			}),
	};
}
