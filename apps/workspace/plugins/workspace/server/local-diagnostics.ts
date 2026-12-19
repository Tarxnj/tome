import { existsSync, lstatSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { readSchema, StepTimingSchema, trySchema, type StepTiming, type DiagnosticsReport } from "@tome/shared";
import { HttpError } from "../../../src/http/http-body.js";
import { stepTelemetry } from "./step-timing.js";

const day = 24 * 60 * 60 * 1000;

export class LocalDiagnostics {
	readonly #path: string;
	readonly #listeners = new Set<(epoch: number) => void>();
	readonly telemetry = stepTelemetry(
		() => this.epoch,
		(epoch, entry) => this.record(epoch, entry),
	);
	#db: DatabaseSync | undefined;
	#enabled = false;
	#broken = false;
	#generation = 1;
	#queue: StepTiming[] = [];
	#pending: NodeJS.Immediate | undefined;
	#timer: NodeJS.Timeout | undefined;

	constructor(dataDir: string) {
		this.#path = join(dataDir, "diagnostics.sqlite");
		if (existsSync(this.#path)) {
			try {
				this.#open();
			} catch {
				this.#fail();
			}
		}
	}

	get epoch() {
		return this.#enabled ? this.#generation : 0;
	}
	subscribe(listener: (epoch: number) => void) {
		this.#listeners.add(listener);
		return () => this.#listeners.delete(listener);
	}

	#open() {
		const file = lstatSync(this.#path, { throwIfNoEntry: false });
		if (file && (!file.isFile() || file.nlink !== 1)) throw new Error("Invalid diagnostics file.");
		const db = new DatabaseSync(this.#path);
		this.#db = db;
		db.exec(`PRAGMA secure_delete=ON;
 CREATE TABLE IF NOT EXISTS recording(id INTEGER PRIMARY KEY CHECK(id=1));
 CREATE TABLE IF NOT EXISTS timings(id INTEGER PRIMARY KEY, stamp INTEGER NOT NULL, entry TEXT NOT NULL);`);
		this.#enabled = Boolean(db.prepare("SELECT id FROM recording").get());
		this.#prune();
		this.#timer = setInterval(
			() => {
				try {
					this.#prune();
				} catch {
					this.#fail();
				}
			},
			60 * 60 * 1000,
		).unref();
	}

	#prune() {
		this.#db
			?.prepare("DELETE FROM timings WHERE stamp<=? OR id <= (SELECT max(id) FROM timings)-1000")
			.run(Date.now() - day);
	}

	record(epoch: number, entry: StepTiming) {
		if (!epoch || epoch !== this.epoch || this.#queue.length >= 1000) return;
		const parsed = trySchema(StepTimingSchema, entry);
		if (!parsed.success) return;
		this.#queue.push({ ...parsed.data, at: Math.min(parsed.data.at, Date.now()) });
		this.#pending ??= setImmediate(() => this.#flush()).unref();
	}

	#flush() {
		clearImmediate(this.#pending);
		this.#pending = undefined;
		const db = this.#db;
		if (!db || !this.#queue.length) return;
		try {
			db.exec("BEGIN IMMEDIATE");
			const insert = db.prepare("INSERT INTO timings(stamp,entry) VALUES(?,?)");
			for (const item of this.#queue) insert.run(item.at, JSON.stringify(item));
			this.#prune();
			db.exec("COMMIT");
			this.#queue = [];
		} catch {
			this.#fail();
		}
	}

	#reset(enabled: boolean) {
		this.#enabled = enabled;
		this.#generation++;
		this.#queue = [];
		clearImmediate(this.#pending);
		this.#pending = undefined;
		for (const notify of this.#listeners) {
			try {
				notify(this.epoch);
			} catch {
				process.emitWarning("Could not update a diagnostics listener.");
			}
		}
	}

	setEnabled(enabled: boolean) {
		if (enabled !== this.#enabled) this.#change(enabled);
	}
	clear() {
		this.#change(this.#enabled);
	}

	#change(enabled: boolean) {
		this.#check();
		try {
			if (enabled && !this.#db) this.#open();
			this.#db?.exec(`BEGIN IMMEDIATE; DELETE FROM timings; DELETE FROM recording;
 ${enabled ? "INSERT INTO recording VALUES(1);" : ""} COMMIT;`);
			this.#reset(enabled);
		} catch {
			this.#fail();
			this.#check();
		}
	}

	snapshot(): DiagnosticsReport {
		this.#flush();
		this.#check();
		const db = this.#db;
		if (!this.#enabled || !db) return { enabled: false, count: 0, entries: [] };
		try {
			this.#prune();
			const count = Number(db.prepare("SELECT COUNT(*) AS n FROM timings").get()?.n);
			const entries = db
				.prepare("SELECT entry FROM timings ORDER BY id DESC LIMIT 50")
				.all()
				.map((row) => readSchema(StepTimingSchema, JSON.parse(String(row.entry))));
			return { enabled: true, count, entries };
		} catch {
			this.#fail();
			throw this.#unavailable();
		}
	}

	#unavailable() {
		return new HttpError(503, "Local diagnostics unavailable. Check the data folder and restart the host.");
	}
	#check() {
		if (this.#broken) throw this.#unavailable();
	}
	#fail() {
		this.#broken = true;
		this.#queue = [];
		this.close();
		process.emitWarning("Local diagnostics stopped. Check the data folder.");
	}

	close() {
		this.#flush();
		clearInterval(this.#timer);
		this.#reset(false);
		this.#listeners.clear();
		const db = this.#db;
		this.#db = undefined;
		try {
			db?.close();
		} catch {
			process.emitWarning("Could not close local diagnostics.");
		}
	}
}
