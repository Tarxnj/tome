import { errorMessage } from "../error-message.ts";

/** The host's queue of runnable session IDs and callback for worker exits. */
export interface SessionSource {
	settings: { files: readonly string[]; contract?: string };
	runnable(): Promise<number[]>;
	exited(id: number, failed: boolean): Promise<void>;
}

/** Stage a set of modules for a worker, activate the staged set or roll it back. */
export type WorkerModuleChange =
	{ phase: "stage"; files: readonly string[]; contract?: string } | { phase: "activate" | "rollback" };

/** Controls and completion signal returned by a session launcher. */
export type SessionProcess = {
	readonly done: Promise<boolean>;
	readonly supportsBundles?: boolean;
	lastActive: number;
	reload(): void;
	changeModules?(change: WorkerModuleChange): Promise<void>;
	syncProviders(): void;
	close(): Promise<unknown>;
};
/** Start workers on demand and retire idle workers while the source retains the queue. */
export class SessionPool<Host extends SessionSource> {
	readonly #running = new Map<number, SessionProcess>();
	readonly #waiting = new Set<number>();
	readonly #retiring = new WeakMap<SessionProcess, Promise<unknown>>();
	readonly #host: Host;
	readonly #launch: (id: number, host: Host) => SessionProcess;
	#timer?: NodeJS.Timeout;
	#closed = false;
	#changing: Promise<void> | undefined;
	constructor(host: Host, launch: (id: number, host: Host) => SessionProcess) {
		this.#launch = launch;
		this.#host = host;
		void this.#poll();
	}
	#live(workers: Iterable<SessionProcess> = this.#running.values()) {
		return Array.from(workers).filter((worker) => !this.#retiring.has(worker));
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
			const now = Date.now();
			for (const id of active) {
				const existing = this.#running.get(id);
				if (existing) existing.lastActive = now;
				else this.#waiting.add(id);
			}
			for (const id of this.#waiting) {
				if (!active.has(id)) {
					this.#waiting.delete(id);
					continue;
				}
				if (this.#running.size >= 4) continue;
				this.#waiting.delete(id);
				let worker: SessionProcess;
				try {
					worker = this.#launch(id, this.#host);
				} catch (error) {
					process.emitWarning(`Unable to start session worker ${id}: ${errorMessage(error)}`);
					continue;
				}
				this.#running.set(id, worker);
				const exited = async (failed: boolean) => {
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
			for (const worker of this.#running.values()) if (this.#retiring.has(worker)) waiting--;
			for (const [id, worker] of this.#running) {
				if (active.has(id) || this.#retiring.has(worker)) continue;
				if (waiting > 0 || now - worker.lastActive > 3000) {
					void this.#retire(worker);
					waiting--;
				}
			}
		} catch (error) {
			if (!this.#closed) process.emitWarning(errorMessage(error));
		} finally {
			if (!this.#closed) this.#timer = setTimeout(() => this.#poll(), 200).unref();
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
		const selection = Object.freeze([...files]);
		const workers = this.#live();
		const coordinated = !!(contract || this.#host.settings.contract);
		if (workers.some((w) => !w.changeModules || (coordinated && !w.supportsBundles)))
			throw new Error("This session launcher needs a restart to change extensions.");
		const prepared = workers.filter((worker) => worker.supportsBundles);
		const legacy = workers.filter((worker) => !worker.supportsBundles);
		const apply = async (targets: SessionProcess[], change: WorkerModuleChange) => {
			const results = await Promise.allSettled(
				this.#live(targets).map(async (worker) => worker.changeModules?.(change)),
			);
			const failure = results.find((result) => result.status === "rejected");
			if (failure) throw failure.reason;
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
		await Promise.all([...this.#running.values()].map((w) => this.#retire(w)));
	}
}
