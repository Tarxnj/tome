import { raceWithAbort, isTimerInterval } from "../platform.ts";
import { ProcessSample, type SessionReport, LoadedModule } from "../transport/protocol.ts";
import { readJsonSchema } from "../transport/schema.ts";
import { errorMessage } from "../error-message.ts";
import { Type } from "typebox";

const loadedModules = Type.Array(LoadedModule);

/** A worker refused a coordinated change before publication. */
export class WorkerModuleError extends Error {
	constructor(cause: unknown) {
		super(errorMessage(cause), { cause });
		this.name = "WorkerModuleError";
	}
}

/** The host's queue of runnable session IDs and callback for worker exits. */
export interface SessionSource {
	settings: { files: readonly string[]; contract?: string };
	/** Check the candidate in a fresh process when there is no live worker to stage it. */
	checkIdleModules?(files: readonly string[], contract: string): Promise<void>;
	runnable(): Promise<number[]>;
	exited(id: number, failed: boolean): Promise<void>;
}

/** Stage a set of modules for a worker, activate the staged set or roll it back. */
export type WorkerModuleChange =
	{ phase: "stage"; files: readonly string[]; contract?: string } | { phase: "activate" | "rollback" };

/** A worker can confirm a selection only after startup or activation succeeds. */
export type WorkerModuleStatus =
	| { id: number; state: "starting" | "unreported" | "retired" }
	| { id: number; state: "reported"; revisions: readonly LoadedModule[]; rejected?: true };

/** Controls and completion signal returned by a session launcher. */
export type SessionProcess = {
	readonly done: Promise<boolean>;
	readonly supportsBundles?: boolean;
	readonly ready?: boolean;
	/** Active revisions reported by this worker. Omit if the launcher has no confirmation. */
	readonly moduleRevisions?: readonly LoadedModule[] | undefined;
	inspect?(signal: AbortSignal): Promise<ProcessSample>;
	/** Optional idle deadline in epoch milliseconds. Queued work still takes precedence. */
	readonly idleUntil?: number;
	lastActive: number;
	reload(): void;
	changeModules?(change: WorkerModuleChange): Promise<void>;
	syncProviders(): void;
	close(): Promise<unknown>;
};

function reportedRevisions(worker: SessionProcess) {
	try {
		const report = worker.moduleRevisions;
		if (report === undefined) return;
		const revisions = readJsonSchema(loadedModules, report);
		return new Set(revisions.map(({ id }) => id)).size === revisions.length ? revisions : undefined;
	} catch {
		// A custom launcher may throw or supply an invalid report. Only a confirmed list can indicate success.
		return undefined;
	}
}

export interface SessionPoolOptions {
	capacity?: number;
	idleMs?: number;
	pollMs?: number;
	inspectMs?: number;
}

/** Start workers on demand and retire idle workers while the source retains the queue. */
export class SessionPool<Host extends SessionSource> {
	readonly #running = new Map<number, { worker: SessionProcess; started: number }>();
	readonly #waiting = new Map<number, number>();
	readonly #retired = new Set<number>();
	#rejected = new WeakSet<SessionProcess>();
	readonly #recovering = new WeakSet<SessionProcess>();
	readonly #options: Required<SessionPoolOptions>;
	#active = new Set<number>();
	readonly #retiring = new WeakMap<SessionProcess, Promise<unknown>>();
	readonly #host: Host;
	readonly #launch: (id: number, host: Host) => SessionProcess;
	#timer?: NodeJS.Timeout;
	#closed = false;
	#changing: Promise<void> | undefined;
	constructor(
		host: Host,
		launch: (id: number, host: Host) => SessionProcess,
		{ capacity = 4, idleMs = 3000, pollMs = 200, inspectMs = 1000 }: SessionPoolOptions = {},
	) {
		if (
			!Number.isSafeInteger(capacity) ||
			capacity < 1 ||
			!(idleMs === 0 || isTimerInterval(idleMs)) ||
			!isTimerInterval(pollMs) ||
			!isTimerInterval(inspectMs)
		)
			throw new RangeError("Invalid worker pool capacity or timer.");
		this.#options = { capacity, idleMs, pollMs, inspectMs };
		this.#launch = launch;
		this.#host = host;
		void this.#poll();
	}
	#workers() {
		return Array.from(this.#running.values(), ({ worker }) => worker);
	}
	#live(workers: readonly SessionProcess[] = this.#workers()) {
		return workers.filter((worker) => !this.#retiring.has(worker));
	}
	#retire(worker: SessionProcess) {
		let pending = this.#retiring.get(worker);
		if (!pending) {
			pending = Promise.resolve()
				.then(() => worker.close())
				.catch((error) => process.emitWarning(errorMessage(error)));
			this.#retiring.set(worker, pending);
		}
		return pending;
	}
	async #poll() {
		try {
			const active = new Set(await this.#host.runnable());
			if (this.#closed || this.#changing) return;
			this.#active = active;
			const now = Date.now();
			for (const id of active) {
				const existing = this.#running.get(id);
				if (existing) existing.worker.lastActive = now;
				else if (!this.#waiting.has(id)) this.#waiting.set(id, now);
			}
			for (const id of this.#waiting.keys()) {
				if (!active.has(id)) {
					this.#waiting.delete(id);
					continue;
				}
				if (this.#running.size >= this.#options.capacity) continue;
				this.#waiting.delete(id);
				let worker: SessionProcess;
				try {
					worker = this.#launch(id, this.#host);
				} catch (error) {
					process.emitWarning(`Unable to start session worker ${id}: ${errorMessage(error)}`);
					continue;
				}
				this.#retired.delete(id);
				this.#running.set(id, { worker, started: now });
				const exited = async (failed: boolean) => {
					if (this.#changing) this.#retired.add(id);
					this.#recovering.add(worker);
					// Hold the session ID through recovery, but stop sending commands as soon as the worker exits.
					const receipt = Promise.resolve()
						.then(() => (this.#closed ? undefined : this.#host.exited(id, failed)))
						.catch((error) => process.emitWarning(errorMessage(error)));
					const closing = this.#retiring.get(worker);
					const recovery = closing ? Promise.all([closing, receipt]) : receipt;
					this.#retiring.set(worker, recovery);
					await recovery;
					if (failed && !this.#closed) await new Promise((resolve) => setTimeout(resolve, 1000).unref());
					this.#running.delete(id);
				};
				void worker.done.then(exited, (error) => {
					process.emitWarning(errorMessage(error));
					return exited(true);
				});
			}
			// Make space for queued conversations without waiting out the warm period.
			let waiting = this.#waiting.size;
			for (const { worker } of this.#running.values()) if (this.#retiring.has(worker)) waiting--;
			for (const [id, { worker }] of this.#running) {
				if (active.has(id) || this.#retiring.has(worker)) continue;
				const keep = worker.idleUntil;
				if (
					waiting > 0 ||
					(now - worker.lastActive > this.#options.idleMs &&
						!(keep !== undefined && Number.isFinite(keep) && now < keep))
				) {
					void this.#retire(worker);
					waiting--;
				}
			}
		} catch (error) {
			if (!this.#closed) process.emitWarning(errorMessage(error));
		} finally {
			if (!this.#closed) this.#timer = setTimeout(() => this.#poll(), this.#options.pollMs).unref();
		}
	}
	/** Read worker acknowledgements without probing processes or inferring success from the saved selection. */
	moduleStatus(): WorkerModuleStatus[] {
		const entries: WorkerModuleStatus[] = [];
		for (const [id, { worker }] of this.#running) {
			if (this.#retiring.has(worker)) {
				entries.push({ id, state: "retired" });
				continue;
			}
			if (worker.ready === false) {
				entries.push({ id, state: "starting" });
				continue;
			}
			const revisions = reportedRevisions(worker);
			if (revisions === undefined) entries.push({ id, state: "unreported" });
			else entries.push({ id, state: "reported", revisions, ...(this.#rejected.has(worker) && { rejected: true }) });
		}
		for (const id of this.#retired) if (!this.#running.has(id)) entries.push({ id, state: "retired" });
		return entries;
	}

	/** Read current capacity, queued sessions and optional per-worker samples. A stalled probe cannot delay work. */
	async inspect(signal?: AbortSignal): Promise<SessionReport> {
		signal?.throwIfAborted();
		const workers: SessionReport["workers"] = [];
		const samples: Promise<void>[] = [];
		for (const [id, { worker, started }] of this.#running) {
			const phase = this.#recovering.has(worker)
				? "recovering"
				: this.#retiring.has(worker)
					? "stopping"
					: worker.ready === false
						? "starting"
						: this.#active.has(id)
							? "running"
							: "idle";
			const current: SessionReport["workers"][number] = {
				id,
				phase,
				since: phase === "idle" ? worker.lastActive : started,
			};
			workers.push(current);
			if (worker.inspect && (phase === "running" || phase === "idle")) {
				const inspect = worker.inspect.bind(worker);
				samples.push(
					this.#sample(inspect, signal).then((value) => {
						if (value) current.sample = value;
					}),
				);
			}
		}
		for (const [id, since] of this.#waiting) workers.push({ id, phase: "queued", since });
		await Promise.all(samples);
		signal?.throwIfAborted();
		return { capacity: this.#options.capacity, updating: !!this.#changing, workers };
	}
	async #sample(read: (abort: AbortSignal) => Promise<ProcessSample>, signal?: AbortSignal) {
		const deadline = new AbortController();
		const timer = setTimeout(() => deadline.abort(), this.#options.inspectMs);
		const stop = signal ? AbortSignal.any([signal, deadline.signal]) : deadline.signal;
		try {
			return readJsonSchema(ProcessSample, await raceWithAbort(read(stop), stop));
		} catch {
			// A starting, stopped or unresponsive worker can still be shown without process measurements.
			return undefined;
		} finally {
			clearTimeout(timer);
		}
	}
	syncProviders() {
		for (const worker of this.#live()) worker.syncProviders();
	}
	whenIdle(change: (host: Host) => void) {
		if (this.#closed || this.#changing || this.#running.size) return false;
		change(this.#host);
		return true;
	}
	reload() {
		for (const worker of this.#live()) worker.reload();
	}
	/** Save the module selection before activating staged workers. A failed save rolls back the staged modules. */
	async changeModules(files: readonly string[], publish: () => void | Promise<void>, contract?: string) {
		if (this.#closed || this.#changing) throw new Error("Extension update unavailable. Try again.");
		this.#retired.clear();
		this.#rejected = new WeakSet();
		const selection = Object.freeze([...files]);
		const workers = this.#live();
		const coordinated = !!(contract || this.#host.settings.contract);
		if (workers.some((w) => !w.changeModules || (coordinated && !w.supportsBundles)))
			throw new Error("This session launcher needs a restart to change extensions.");
		const prepared = workers.filter((worker) => worker.supportsBundles);
		const legacy = workers.filter((worker) => !worker.supportsBundles);
		const apply = async (targets: SessionProcess[], change: WorkerModuleChange) => {
			const results = await Promise.allSettled(
				this.#live(targets).map(async (worker) => {
					try {
						await worker.changeModules?.(change);
					} catch (error) {
						this.#rejected.add(worker);
						throw error;
					}
				}),
			);
			const failure = results.find((result) => result.status === "rejected");
			if (failure) throw new WorkerModuleError(failure.reason);
		};
		const finish = (targets: SessionProcess[], phase: "activate" | "rollback") =>
			Promise.all(
				this.#live(targets).map(async (worker) => {
					try {
						await worker.changeModules?.({ phase });
					} catch (error) {
						// The saved decision wins. A replacement worker starts from the selected files.
						process.emitWarning(`Replacing a session worker after extension ${phase}: ${errorMessage(error)}`);
						await this.#retire(worker);
					}
				}),
			);
		const finished = Promise.withResolvers<void>();
		this.#changing = finished.promise;
		try {
			try {
				if (!workers.length && contract) await this.#host.checkIdleModules?.(selection, contract);
				await apply(
					workers,
					Object.freeze({ phase: "stage", files: selection, ...(contract === undefined ? {} : { contract }) }),
				);
				if (legacy.length) await apply(legacy, { phase: "activate" });
				if (this.#closed) throw new Error("Host closing during extension update.");
				const saved = publish();
				if (saved) await saved;
				this.#host.settings.files = selection;
				if (contract === undefined) delete this.#host.settings.contract;
				else this.#host.settings.contract = contract;
			} catch (error) {
				await finish(workers, "rollback");
				throw error;
			}
			await finish(prepared, "activate");
		} finally {
			this.#changing = undefined;
			finished.resolve();
		}
	}
	async close() {
		this.#closed = true;
		clearTimeout(this.#timer);
		if (this.#changing) await this.#changing;
		await Promise.all(this.#workers().map((w) => this.#retire(w)));
	}
}
export { sampleProcess, serveProcessSamples, connectProcessSamples } from "./process-samples.ts";
