import type { TSchema, Static } from "typebox";
import { parseJson, jsonEqual, stringifyJson } from "../json.ts";
import { readJsonSchema } from "../transport/schema.ts";
import { isTimerInterval, delay } from "../platform.ts";
import type { SqliteDatabase, SqliteExecutor } from "../sqlite/database.ts";
import { jobStore, prepareJobs, type JobRow, type JobStatus } from "./store.ts";

import { captureJobContract, checkJobContract, versionedJobs } from "./versions.ts";

export type { JobUpgrade, JobVersionCount } from "./versions.ts";
export type { JobStatus } from "./store.ts";
export interface JobContract {
	readonly name: string;
	readonly version: number;
	readonly request: TSchema;
	readonly result: TSchema;
	readonly progress: TSchema;
	readonly input: TSchema;
}
export type JobSnapshot<C extends JobContract> = {
	readonly id: string;
	readonly request: Static<C["request"]>;
	readonly attempt: number;
	readonly created: number;
	readonly updated: number;
	readonly progress?: Static<C["progress"]>;
} & (
	| { readonly status: "completed"; readonly result: Static<C["result"]> }
	| { readonly status: Exclude<JobStatus, "completed"> }
);
export interface JobContext<C extends JobContract> {
	readonly id: string;
	readonly request: Static<C["request"]>;
	readonly attempt: number;
	readonly signal: AbortSignal;
	/** Stable for the same action across attempts, workers and contract upgrades. */
	operationKey(action: string): Promise<string>;
	report(progress: Static<C["progress"]>): Promise<void>;
	/** Consume the next input once. This is not an external side effect receipt. */
	receive(): Promise<Static<C["input"]>>;
}
export interface JobWorker<C extends JobContract> {
	readonly signal: AbortSignal;
	run: (job: JobContext<C>) => Promise<Static<C["result"]>>;
	/** Commit local changes alongside the result using this transaction. */
	finish?: (
		tx: SqliteExecutor,
		completed: { id: string; attempt: number; result: Static<C["result"]> },
	) => Promise<void>;
	/** Throw to stop accepting work and abort the remaining handlers. */
	onError: (error: unknown, id: string) => void | Promise<void>;
}
export interface JobOptions {
	scope: string;
	concurrency?: number;
	leaseMs?: number;
	pollMs?: number;
	now?: () => number;
	/** Hold interrupted jobs for review by default. Count the first attempt toward maxAttempts. */
	onInterrupt?: "review" | "cancel" | { readonly maxAttempts: number };
}
function valid(value: string) {
	if (
		typeof value !== "string" ||
		!value.trim() ||
		value.length > 512 ||
		!value.isWellFormed() ||
		value.includes("\0")
	)
		throw new TypeError("Invalid job identifier.");
}
function decode<S extends TSchema>(schema: S, body: string): Static<S> {
	return readJsonSchema(schema, parseJson(body));
}
function encode(schema: TSchema, value: unknown) {
	return stringifyJson(readJsonSchema(schema, value));
}

function snapshot<C extends JobContract>(contract: Pick<C, keyof JobContract>, row: JobRow): JobSnapshot<C> {
	const current = {
		id: row.id,
		attempt: row.attempt,
		created: row.created,
		updated: row.updated,
		request: decode<C["request"]>(contract.request, row.request),
		...(row.progress === null ? {} : { progress: decode<C["progress"]>(contract.progress, row.progress) }),
	};
	if (row.status === "completed") {
		if (row.output === null) throw new Error("Missing job result.");
		return { ...current, status: row.status, result: decode<C["result"]>(contract.result, row.output) };
	}
	return { ...current, status: row.status };
}

/** Each queue belongs to one trusted application scope. Check access before calling these operations. */
export async function openJobs<C extends JobContract>(db: SqliteDatabase, definition: C, options: JobOptions) {
	const contract = captureJobContract(definition);
	const { scope, concurrency = 1, leaseMs = 30000, pollMs = 250, now = Date.now } = options;
	const { name, version } = contract;
	const policy = options.onInterrupt;
	const onInterrupt =
		typeof policy === "object" && policy !== null ? { maxAttempts: policy.maxAttempts } : (policy ?? "review");
	if (
		onInterrupt !== "review" &&
		onInterrupt !== "cancel" &&
		(!Number.isSafeInteger(onInterrupt.maxAttempts) || onInterrupt.maxAttempts < 1)
	)
		throw new RangeError("Invalid job interruption policy.");
	valid(scope);
	valid(name);
	if (
		!Number.isSafeInteger(version) ||
		version < 1 ||
		!Number.isSafeInteger(concurrency) ||
		concurrency < 1 ||
		!isTimerInterval(leaseMs) ||
		leaseMs < 3 ||
		!isTimerInterval(pollMs)
	)
		throw new RangeError("Invalid queue version, concurrency or timer.");
	if (db.readOnly) await checkJobContract(db, scope, contract, true);
	else await prepareJobs(db, scope, contract);
	const store = jobStore(db, { scope, concurrency, leaseMs, now, name, version, onInterrupt });
	function prepareSubmission(id: string, request: Static<C["request"]>) {
		if (db.readOnly) throw new Error("Cannot submit to a read-only queue.");
		valid(id);
		const body = encode(contract.request, request);
		return async (sql: SqliteExecutor) => {
			const previous = await store.insert(sql, id, body);
			if (previous === undefined) return true;
			if (previous === null || !jsonEqual(parseJson(previous), parseJson(body)))
				throw new Error("Job ID already used with a different request or version.");
			return false;
		};
	}
	const running = new Map<string, AbortController>();
	async function execute(
		lease: NonNullable<Awaited<ReturnType<typeof store.claim>>>,
		run: JobWorker<C>["run"],
		finish?: JobWorker<C>["finish"],
		stop?: AbortSignal,
	) {
		const { id, attempt } = lease;
		const controller = new AbortController();
		const signal = stop ? AbortSignal.any([stop, controller.signal]) : controller.signal;
		running.set(id, controller);
		let timer: ReturnType<typeof setTimeout> | undefined;
		let renewalFailure: { error: unknown } | undefined;
		function renew() {
			timer = setTimeout(
				async () => {
					try {
						if (!(await store.renew(lease))) controller.abort();
						else if (!signal.aborted) renew();
					} catch (error) {
						if (!signal.aborted) {
							renewalFailure = { error };
							controller.abort(error);
						}
					}
				},
				Math.floor(leaseMs / 3),
			);
		}
		async function receive() {
			while (true) {
				signal.throwIfAborted();
				const item = await store.take(lease, (body) => decode<C["input"]>(contract.input, body), signal);
				if (item === null) controller.abort();
				signal.throwIfAborted();
				if (item) return item.value;
				await delay(pollMs, undefined, { signal });
			}
		}
		renew();
		try {
			signal.throwIfAborted();
			const result = await run({
				id,
				attempt,
				signal,
				receive,
				async operationKey(action) {
					valid(action);
					const bytes = new TextEncoder().encode(JSON.stringify(["tome-job", scope, name, id, action]));
					const digest = await crypto.subtle.digest("SHA-256", bytes);
					return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
				},
				request: decode<C["request"]>(contract.request, lease.request),
				async report(value) {
					signal.throwIfAborted();
					if (!(await store.report(lease, encode(contract.progress, value), signal))) controller.abort();
					signal.throwIfAborted();
				},
			});
			signal.throwIfAborted();
			const output = encode(contract.result, result);
			await store.finish(lease, "completed", output, async (tx) => {
				signal.throwIfAborted();
				await finish?.(tx, { id, attempt, result: decode<C["result"]>(contract.result, output) });
				signal.throwIfAborted();
			});
		} catch (error) {
			const interrupted = signal.aborted;
			await store.finish(lease, interrupted ? "interrupted" : "failed", null);
			if (renewalFailure) throw renewalFailure.error;
			if (!interrupted || stop?.aborted) throw error;
		} finally {
			clearTimeout(timer);
			controller.abort();
			if (running.get(id) === controller) running.delete(id);
		}
	}

	return {
		...versionedJobs<C>(db, scope, contract),
		submitIn: async (sql: SqliteExecutor, id: string, request: Static<C["request"]>) =>
			prepareSubmission(id, request)(sql),
		submit: async (id: string, request: Static<C["request"]>) => db.transaction(prepareSubmission(id, request)),
		async get(id: string) {
			valid(id);
			const row = await store.get(id);
			return row && snapshot<C>(contract, row);
		},
		async list(limit = 100) {
			if (!Number.isSafeInteger(limit) || limit < 1 || limit > 10000) throw new RangeError("Invalid job page size.");
			return (await store.list(limit)).map((row) => snapshot<C>(contract, row));
		},
		async send(id: string, input: Static<C["input"]>) {
			valid(id);
			return store.send(id, encode(contract.input, input));
		},
		recover: store.recover,
		async retry(id: string) {
			valid(id);
			return store.retry(id);
		},
		async cancel(id: string) {
			valid(id);
			const changed = await store.cancel(id);
			if (changed) running.get(id)?.abort();
			return changed;
		},
		/** Claim one intent. A lost lease fences late writes. Interrupted work waits for review by default. */
		async runNext(run: JobWorker<C>["run"], finish?: JobWorker<C>["finish"], stop?: AbortSignal) {
			stop?.throwIfAborted();
			const lease = await store.claim(stop);
			if (!lease) return false;
			await execute(lease, run, finish, stop);
			return true;
		},
		/** Poll from one place per worker pool. Abort to stop taking requests and wait for running handlers. */
		async serve(worker: JobWorker<C>) {
			const pool = new AbortController();
			const signal = AbortSignal.any([worker.signal, pool.signal]);
			const pending = new Set<Promise<void>>();
			let wake: AbortController | undefined;
			try {
				while (!signal.aborted) {
					const lease = pending.size < concurrency && (await store.claim(signal));
					if (lease) {
						const task = execute(lease, worker.run, worker.finish, signal)
							.catch(async (error) => {
								if (!signal.aborted || error !== signal.reason) await worker.onError(error, lease.id);
							})
							.catch((error) => pool.abort(error))
							.finally(() => {
								pending.delete(task);
								wake?.abort();
							});
						pending.add(task);
						continue;
					}
					wake = new AbortController();
					const until = AbortSignal.any([signal, wake.signal]);
					await delay(pollMs, undefined, { signal: until }).catch((error) => {
						if (!until.aborted) throw error;
					});
				}
				pool.signal.throwIfAborted();
			} catch (error) {
				if (!worker.signal.aborted || error !== worker.signal.reason) throw error;
			} finally {
				pool.abort();
				await Promise.all(pending);
			}
		},
	};
}
