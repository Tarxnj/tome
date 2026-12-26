import { randomInt } from "node:crypto";
import { existsSync, lstatSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { copyJson, parseJson } from "../json.ts";
import { ListenerSet, notifyObserver } from "../state/observer.ts";

export interface RecordingLimits {
	readonly maxEntries?: number;
	readonly maxAgeMs?: number;
	readonly reportSize?: number;
}

export interface RecordingSnapshot<T> {
	enabled: boolean;
	count: number;
	entries: T[];
}

/** One local writer per file. The application selects a strict parser for its diagnostic events. */
export class SqliteRecorder<T extends { readonly at: number }> {
	readonly #parse: (value: unknown) => T;
	readonly #maxEntries: number;
	readonly #maxAgeMs: number;
	readonly #reportSize: number;
	readonly #path: string;
	readonly #listeners = new ListenerSet<[number]>();
	#db: DatabaseSync | undefined;
	#enabled = false;
	#closed = false;
	// Delayed reports from a prior writer must not inherit the new writer’s opt-in.
	#generation = randomInt(1, 2 ** 48);
	#queue: T[] = [];
	#pending: NodeJS.Immediate | undefined;
	#timer: NodeJS.Timeout | undefined;

	constructor(path: string, parse: (value: unknown) => T, limits: RecordingLimits = {}) {
		this.#path = path;
		this.#parse = parse;
		this.#maxEntries = limits.maxEntries ?? 1000;
		this.#maxAgeMs = limits.maxAgeMs ?? 24 * 60 * 60 * 1000;
		this.#reportSize = limits.reportSize ?? 50;
		for (const size of [this.#maxEntries, this.#maxAgeMs, this.#reportSize]) {
			if (!Number.isSafeInteger(size) || size < 1) throw new RangeError("Invalid recording limit.");
		}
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
		return this.#closed ? () => false : this.#listeners.subscribe(listener);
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
		const cutoff = Date.now() - this.#maxAgeMs;
		this.#db
			?.prepare(`DELETE FROM timings WHERE stamp <= ? OR id <= (
				SELECT id FROM timings WHERE stamp > ? ORDER BY id DESC LIMIT 1 OFFSET ?
			)`)
			.run(cutoff, cutoff, this.#maxEntries);
	}

	record(epoch: number, entry: T) {
		if (!epoch || epoch !== this.epoch || this.#queue.length >= this.#maxEntries) return;
		try {
			const sample = this.#parse(copyJson(entry));
			const now = Date.now();
			if (!Number.isSafeInteger(sample.at) || sample.at <= now - this.#maxAgeMs) return;
			this.#queue.push({ ...sample, at: Math.min(sample.at, now) });
		} catch {
			return;
		}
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
		for (const notify of this.#listeners.snapshot()) {
			notifyObserver(
				() => notify(this.epoch),
				() => process.emitWarning("Could not update a diagnostics listener."),
			);
		}
	}

	setEnabled(enabled: boolean) {
		this.#check();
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

	snapshot(): RecordingSnapshot<T> {
		return this.#read(this.#reportSize);
	}
	/** All retained events, newest first. Retention and opt-in rules still apply. */
	history(): readonly T[] {
		return this.#read(this.#maxEntries).entries;
	}
	#read(limit: number): RecordingSnapshot<T> {
		this.#flush();
		this.#check();
		const db = this.#db;
		if (!this.#enabled || !db) return { enabled: false, count: 0, entries: [] };
		try {
			this.#prune();
			const count = Number(db.prepare("SELECT COUNT(*) AS n FROM timings").get()?.n);
			const entries = db
				.prepare("SELECT entry FROM timings ORDER BY id DESC LIMIT ?")
				.all(limit)
				.map((row) => this.#parse(parseJson(String(row.entry))));
			return { enabled: true, count, entries };
		} catch {
			this.#fail();
			throw this.unavailable();
		}
	}

	protected unavailable() {
		return new Error("Local diagnostics unavailable. Check the data folder and restart the host.");
	}
	#check() {
		if (this.#closed) throw this.unavailable();
	}
	#fail() {
		this.#queue = [];
		this.close();
		process.emitWarning("Local diagnostics stopped. Check the data folder.");
	}

	close() {
		if (this.#closed) return;
		this.#closed = true;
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
