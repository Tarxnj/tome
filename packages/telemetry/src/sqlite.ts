import { DatabaseSync } from "node:sqlite";
import type { MetricQuery, StoredMetric, StoredSpan, StoredTrace, TelemetryStore, TraceQuery } from "./index.ts";
import { notifyObserver } from "./observer.ts";
import { compareIds } from "./recorders/id-order.ts";
import { RecordingContext, snapshotMetric, tracePage } from "./recorders/memory.ts";

export interface SqliteTelemetryOptions {
	readonly retentionMs?: number;
	readonly maxPending?: number;
	readonly onError?: (error: unknown) => void;
}

const schema = `
	CREATE TABLE IF NOT EXISTS tome_telemetry_spans (
		id BLOB PRIMARY KEY,
		trace BLOB NOT NULL,
		started REAL NOT NULL,
		ended REAL NOT NULL,
		body TEXT NOT NULL
	) WITHOUT ROWID;
	CREATE INDEX IF NOT EXISTS tome_telemetry_trace ON tome_telemetry_spans(trace, started);
	CREATE INDEX IF NOT EXISTS tome_telemetry_expiry ON tome_telemetry_spans(ended);
	CREATE TABLE IF NOT EXISTS tome_telemetry_metrics (
		interval INTEGER NOT NULL,
		series TEXT NOT NULL,
		n INTEGER NOT NULL,
		total REAL NOT NULL,
		low REAL NOT NULL,
		high REAL NOT NULL,
		PRIMARY KEY(interval,series)
	) WITHOUT ROWID;
	CREATE INDEX IF NOT EXISTS tome_telemetry_by_name ON tome_telemetry_metrics(json_extract(series,'$.name'),interval);
`;

const traceQuery = `
	WITH roots AS (
		SELECT trace, min(started) AS first
		FROM tome_telemetry_spans GROUP BY trace
	), page AS (
		SELECT trace, first FROM roots AS r
		WHERE ($after IS NULL OR first < $after OR (first = $after AND trace > $id))
			AND ($min IS NULL OR first >= $min)
			AND ($max IS NULL OR first <= $max)
			AND ($name IS NULL OR $name = (
				SELECT json_extract(body, '$.name') FROM tome_telemetry_spans
				WHERE trace = r.trace ORDER BY started, length(id), id LIMIT 1
			))
			AND ($errors = 0 OR EXISTS (
				SELECT 1 FROM tome_telemetry_spans WHERE trace = r.trace AND json_extract(body,'$.status.status') = 'error'
			))
			AND ($attrs IS NULL OR EXISTS (
				SELECT 1 FROM tome_telemetry_spans AS s WHERE s.trace = r.trace AND NOT EXISTS (
					SELECT 1 FROM json_each($attrs) AS filter WHERE NOT EXISTS (
						SELECT 1 FROM json_each(s.body, '$.attributes') AS a
						WHERE a.key = filter.key AND a.type = filter.type AND a.value = filter.value
					)
				)
			))
		ORDER BY first DESC, trace LIMIT $limit
	)
	SELECT s.body FROM page JOIN tome_telemetry_spans AS s USING(trace)
	ORDER BY page.first DESC, page.trace, s.started, length(s.id), s.id
`;

function ordinal(id: string) {
	return Buffer.from(id, "utf16le").swap16();
}

function positive(value: number, name: string) {
	if (!Number.isSafeInteger(value) || value < 1) throw new TypeError(`${name} must be a positive integer.`);
	return value;
}

function readSpan(row: { [key: string]: unknown }): StoredSpan {
	return JSON.parse(String(row.body));
}

type Interval = { intervalMs: number; series: string; count: number; sum: number; min: number; max: number };

export class SqliteTelemetryContext extends RecordingContext implements TelemetryStore, Disposable {
	readonly #db: DatabaseSync;
	readonly #timer: NodeJS.Timeout;
	readonly #capacity: number;
	readonly #retention: number;
	readonly #spans = new Map<string, StoredSpan>();
	readonly #metrics = new Map<string, Interval>();
	#droppedSpans = 0;
	#droppedMeasurements = 0;
	#nextCleanup = -Infinity;
	#closed = false;

	constructor(path: string, options: SqliteTelemetryOptions = {}) {
		super({
			settled: (row) => this.#span(row),
			measure: (item) => this.#metric(snapshotMetric(item)),
		});
		this.#capacity = positive(options.maxPending ?? 4096, "maxPending");
		this.#retention = positive(options.retentionMs ?? 7 * 24 * 60 * 60 * 1000, "retentionMs");
		const { onError } = options;
		this.#db = new DatabaseSync(path);
		try {
			this.#db.exec(schema);
			this.flush();
			this.#timer = setInterval(() => notifyObserver(() => this.flush(), onError), 1000).unref();
		} catch (error) {
			this.#db.close();
			throw error;
		}
	}

	get droppedSpans() {
		return this.#droppedSpans;
	}

	get droppedMeasurements() {
		return this.#droppedMeasurements;
	}

	#span(row: StoredSpan) {
		if (this.#closed || this.#spans.has(row.id)) return;
		if (this.#spans.size >= this.#capacity) this.#droppedSpans++;
		else this.#spans.set(row.id, row);
	}

	#metric(row: StoredMetric) {
		if (this.#closed) return;
		const { intervalMs, name, kind, unit, count, sum, min, max } = row;
		const attributes = Object.fromEntries(Object.entries(row.attributes).sort(([a], [b]) => compareIds(a, b)));
		const series = JSON.stringify({ name, kind, unit, attributes });
		const key = `${intervalMs}:${series}`;
		const current = this.#metrics.get(key);
		if (current) {
			current.count += count;
			current.sum += sum;
			current.min = Math.min(current.min, min);
			current.max = Math.max(current.max, max);
		} else if (this.#metrics.size >= this.#capacity) this.#droppedMeasurements += count;
		else this.#metrics.set(key, { intervalMs, series, count, sum, min, max });
	}

	ingest(batch: { readonly spans?: readonly StoredSpan[]; readonly metrics?: readonly StoredMetric[] }): void {
		if (this.#closed) throw new Error("Telemetry store is closed.");
		for (const span of batch.spans ?? []) this.#span(structuredClone(span));
		for (const metric of batch.metrics ?? []) this.#metric(metric);
	}

	flush(): void {
		if (this.#closed) throw new Error("Telemetry store is closed.");
		const now = Date.now();
		if (!this.#spans.size && !this.#metrics.size && now < this.#nextCleanup) return;
		this.#db.exec("BEGIN IMMEDIATE");
		try {
			const insert = this.#db.prepare(
				"INSERT INTO tome_telemetry_spans VALUES(?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
			);
			for (const row of this.#spans.values())
				insert.run(ordinal(row.id), ordinal(row.traceId), row.startedMs, row.endedMs, JSON.stringify(row));
			const merge = this.#db.prepare(`INSERT INTO tome_telemetry_metrics VALUES(?,?,?,?,?,?)
				ON CONFLICT(interval,series) DO UPDATE SET
					n = n + excluded.n, total = total + excluded.total,
					low = min(low, excluded.low), high = max(high, excluded.high)`);
			for (const row of this.#metrics.values())
				merge.run(row.intervalMs, row.series, row.count, row.sum, row.min, row.max);
			const cutoff = now - this.#retention;
			this.#db.prepare("DELETE FROM tome_telemetry_spans WHERE ended < ?").run(cutoff);
			this.#db.prepare("DELETE FROM tome_telemetry_metrics WHERE interval <= ?").run(cutoff - 10_000);
			this.#db.exec("COMMIT");
		} catch (error) {
			if (this.#db.isTransaction) this.#db.exec("ROLLBACK");
			throw error;
		}
		this.#spans.clear();
		this.#metrics.clear();
		this.#nextCleanup = now + Math.min(60_000, this.#retention);
	}

	close(): void {
		if (this.#closed) return;
		clearInterval(this.#timer);
		try {
			this.flush();
		} finally {
			this.#closed = true;
			this.#spans.clear();
			this.#metrics.clear();
			this.#db.close();
		}
	}

	[Symbol.dispose]() {
		this.close();
	}

	async getTrace(traceId: string): Promise<StoredTrace | undefined> {
		this.flush();
		const spans = this.#db
			.prepare("SELECT body FROM tome_telemetry_spans WHERE trace = ? ORDER BY started, length(id), id")
			.all(ordinal(traceId))
			.map(readSpan);
		return spans.length ? { traceId, spans } : undefined;
	}

	async findTraces(query: TraceQuery = {}): Promise<{ traces: readonly StoredTrace[]; cursor?: string }> {
		const { limit, after } = tracePage(query);
		this.flush();
		const rows = this.#db.prepare(traceQuery).iterate({
			$min: query.startMin ?? null,
			$max: query.startMax ?? null,
			$name: query.name ?? null,
			$errors: Number(!!query.errors),
			$attrs: query.attributes ? JSON.stringify(query.attributes) : null,
			$after: after?.start ?? null,
			$id: after ? ordinal(after.id) : null,
			$limit: limit + 1,
		});
		const traces: StoredTrace[] = [];
		let last: StoredSpan | undefined;
		let spans: StoredSpan[] = [];
		for (const row of rows) {
			const span = readSpan(row);
			if (last?.traceId !== span.traceId) {
				if (last && traces.length === limit)
					return { traces, cursor: JSON.stringify([last.startedMs, last.traceId]) };
				last = span;
				spans = [];
				traces.push({ traceId: span.traceId, spans });
			}
			spans.push(span);
		}
		return { traces };
	}

	async findMetrics(query: MetricQuery): Promise<readonly StoredMetric[]> {
		this.flush();
		const filters = Object.entries(query.attributes ?? {});
		const rows = this.#db
			.prepare(`SELECT * FROM tome_telemetry_metrics WHERE json_extract(series,'$.name') = $name
			AND ($min IS NULL OR interval >= $min) AND ($max IS NULL OR interval <= $max) ORDER BY interval,series`)
			.iterate({ $name: query.name, $min: query.startMin ?? null, $max: query.startMax ?? null });
		const results: StoredMetric[] = [];
		for (const row of rows) {
			const series: Pick<StoredMetric, "name" | "kind" | "unit" | "attributes"> = JSON.parse(String(row.series));
			if (filters.every(([key, value]) => series.attributes[key] === value))
				results.push({
					...series,
					intervalMs: Number(row.interval),
					count: Number(row.n),
					sum: Number(row.total),
					min: Number(row.low),
					max: Number(row.high),
				});
		}
		return results;
	}
}
