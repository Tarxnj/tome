import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, test, vi } from "vitest";
import { expectPresent } from "../../../test/expect-present.ts";
import { InMemoryTelemetryContext } from "../src/index.ts";
import { SqliteTelemetryContext } from "../src/sqlite.ts";

const folders: string[] = [];
function database() {
	const folder = mkdtempSync(join(tmpdir(), "tome-telemetry-"));
	folders.push(folder);
	return join(folder, "store.db");
}
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
});

test("a SQLite writer continues a remote trace, imports its parent once and keeps detached events and links across restarts", async () => {
	const path = database();
	const sender = new InMemoryTelemetryContext();
	const carrier = await sender.startSpan({ name: "request", attributes: { tags: ["original"] } }, (span) =>
		sender.inject(span),
	);
	const parent = expectPresent((await sender.findTraces()).traces[0]);
	const root = expectPresent(parent.spans[0]);
	{
		using writer = new SqliteTelemetryContext(path);
		const remote = writer.extract(carrier);
		const failure = new TypeError("unavailable");
		await expect(
			writer.startSpan({ name: "linked", links: [{ context: remote }] }, () => {
				throw failure;
			}),
		).rejects.toBe(failure);
		await remote.startSpan({ name: "worker" }, (span) => {
			span.addEvent("accepted", { batch: 2 });
			span.setAttributes({ count: 1 });
		});
		writer.ingest({ spans: parent.spans });
		root.attributes.tags = ["mutated"];
		writer.ingest({ spans: parent.spans });
		writer.flush();
		writer.ingest({ spans: parent.spans });
		writer.close();
	}
	using restored = new SqliteTelemetryContext(path);
	expect((await restored.getTrace(parent.traceId))?.spans).toMatchObject([
		{ name: "request", attributes: { tags: ["original"] } },
		{
			name: "worker",
			parentId: root.id,
			events: [{ name: "accepted", attributes: { batch: 2 } }],
			attributes: { count: 1 },
		},
	]);
	const errors = (await restored.findTraces({ errors: true })).traces;
	expect(errors).toMatchObject([
		{
			spans: [
				{
					name: "linked",
					links: [{ traceId: parent.traceId, spanId: root.id }],
					status: { status: "error", error: { name: "TypeError", message: "unavailable" } },
				},
			],
		},
	]);
	expect(await restored.getTrace("missing")).toBeUndefined();
});

test("partial metric flushes combine each series per interval and distinguish units, instruments and scalar types", async () => {
	const path = database();
	const now = vi.spyOn(Date, "now").mockReturnValue(15_000);
	{
		using store = new SqliteTelemetryContext(path);
		const instrument = store.histogram("work", { unit: "ms" });
		instrument.record(12, { queue: "a", success: true });
		instrument.record(15, { success: true, queue: "a" });
		store.flush();
		instrument.record(9, { success: true, queue: "a" });
		store.histogram("work", { unit: "s" }).record(4, { queue: "a", success: true });
		store.counter("work", { unit: "ms" }).add(2, { queue: "a", success: true });
		store.upDownCounter("work").add(-3, { queue: "a", success: 1 });
		now.mockReturnValue(20_000);
		instrument.record(1, { queue: "a", success: true });
	}
	using restored = new SqliteTelemetryContext(path);
	const first = await restored.findMetrics({
		name: "work",
		startMin: 10_000,
		startMax: 10_000,
		attributes: { success: true },
	});
	expect(first).toHaveLength(3);
	expect(first).toEqual(
		expect.arrayContaining([
			{
				name: "work",
				intervalMs: 10_000,
				kind: "histogram",
				unit: "ms",
				attributes: { queue: "a", success: true },
				count: 3,
				sum: 36,
				min: 9,
				max: 15,
			},
			expect.objectContaining({ kind: "histogram", unit: "s", sum: 4 }),
			expect.objectContaining({ kind: "counter", unit: "ms", sum: 2 }),
		]),
	);
	expect(await restored.findMetrics({ name: "work", startMin: 20_000 })).toMatchObject([{ count: 1, sum: 1 }]);
	expect(await restored.findMetrics({ name: "work", attributes: { success: 1 } })).toMatchObject([{ sum: -3 }]);
	expect(await restored.findMetrics({ name: "unknown" })).toEqual([]);
});

test("imports metric snapshots once per delivery and combines them with local measurements", async () => {
	vi.spyOn(Date, "now").mockReturnValue(15_000);
	const sender = new InMemoryTelemetryContext();
	sender.counter("work").add(2, { status: "ok" });
	const metrics = await sender.findMetrics({ name: "work" });
	using receiver = new SqliteTelemetryContext(":memory:");
	receiver.ingest({ metrics });
	expectPresent(metrics[0]).attributes.status = "changed";
	receiver.counter("work").add(3, { status: "ok" });
	const query = { name: "work", attributes: { status: "ok" } };
	const combined = await receiver.findMetrics(query);
	expect(combined).toMatchObject([{ count: 2, sum: 5, min: 2, max: 3 }]);
	expectPresent(combined[0]).attributes.status = "modified";
	expect(await receiver.findMetrics(query)).toMatchObject([{ attributes: { status: "ok" } }]);
});

test("a blocked automatic flush leaves a bounded retryable batch and preserves application results", async () => {
	const path = database();
	vi.useFakeTimers({ now: 15_000 });
	const report = vi.fn(() => {
		throw new Error("observer failure");
	});
	using store = new SqliteTelemetryContext(path, { maxPending: 1, onError: report });
	const blocker = new DatabaseSync(path);
	try {
		blocker.exec("BEGIN IMMEDIATE");
		await expect(store.startSpan({ name: "accepted" }, () => 42)).resolves.toBe(42);
		const count = store.counter("items");
		count.add(2);
		vi.advanceTimersByTime(1000);
		expect(report).toHaveBeenCalledOnce();
		await store.startSpan({ name: "overflow" }, () => {});
		count.add(3);
		count.add(7, { other: true });
		expect(store.droppedSpans).toBe(1);
		expect(store.droppedMeasurements).toBe(1);
		expect(() => store.flush()).toThrow(/locked|busy/i);
	} finally {
		blocker.close();
	}
	store.flush();
	expect((await store.findTraces()).traces).toMatchObject([{ spans: [{ name: "accepted" }] }]);
	expect(await store.findMetrics({ name: "items" })).toMatchObject([{ count: 2, sum: 5 }]);
	store.close();
	expect(vi.getTimerCount()).toBe(0);
	await expect(store.startSpan({ name: "late" }, () => 19)).resolves.toBe(19);
	await expect(store.findTraces()).rejects.toThrow(/closed/);
});

test("an expired trace and its metric intervals are removed when the writer reopens", async () => {
	const path = database();
	const now = vi.spyOn(Date, "now").mockReturnValue(15_000);
	{
		using store = new SqliteTelemetryContext(path);
		await store.startSpan({ name: "early" }, () => {});
		store.counter("seen").add(1);
		now.mockReturnValue(30_000);
		await store.startSpan({ name: "recent" }, () => {});
		store.counter("seen").add(2);
	}
	now.mockReturnValue(35_000);
	using next = new SqliteTelemetryContext(path, { retentionMs: 10_000 });
	expect((await next.findTraces()).traces).toMatchObject([{ spans: [{ name: "recent" }] }]);
	expect(await next.findMetrics({ name: "seen" })).toMatchObject([{ sum: 2 }]);
});

test("SQLite rejects invalid limits and cursors and pages remote identifiers in ordinal order", async () => {
	for (const value of [0, 1.2, -1, Number.NaN, Infinity]) {
		expect(() => new SqliteTelemetryContext(":memory:", { maxPending: value })).toThrow();
		expect(() => new SqliteTelemetryContext(":memory:", { retentionMs: value })).toThrow();
	}
	using store = new SqliteTelemetryContext(":memory:");
	await expect(store.findTraces({ limit: 0 })).rejects.toThrow(/limit/);
	await expect(store.findTraces({ cursor: "[]" })).rejects.toThrow(/cursor/);
	vi.spyOn(Date, "now").mockReturnValue(10_000);
	vi.spyOn(performance, "now").mockReturnValue(0);
	const names = ["🌐", "\uE000", "third", "10", "2"];
	for (const id of names)
		await store
			.extract({
				"tome-memory-scope": "remote",
				"tome-memory-span": "parent",
				"tome-memory-trace": id,
			})
			.startSpan({ name: id }, () => {});
	const first = await store.findTraces({ limit: 4 });
	const second = await store.findTraces({ cursor: expectPresent(first.cursor) });
	expect([...first.traces, ...second.traces].map((item) => item.traceId)).toEqual(names.sort());
	expect(second.cursor).toBeUndefined();
});

test.each(["ROLLBACK", "ABORT"])("retains the failing write and original error after a database %s", async (mode) => {
	const path = database();
	using store = new SqliteTelemetryContext(path);
	const connection = new DatabaseSync(path);
	try {
		connection.exec(`CREATE TRIGGER stop_metrics BEFORE INSERT ON tome_telemetry_metrics
			BEGIN SELECT RAISE(${mode},'recorder unavailable'); END`);
		await store.startSpan({ name: "one" }, () => {});
		store.counter("events").add(2);
		try {
			expect(() => store.flush()).toThrow(/recorder unavailable/);
			expect(connection.prepare("SELECT count(*) AS n FROM tome_telemetry_spans").get()?.n).toBe(0);
		} finally {
			connection.exec("DROP TRIGGER stop_metrics");
		}
		store.flush();
		expect((await store.findTraces()).traces).toMatchObject([{ spans: [{ name: "one" }] }]);
		expect(await store.findMetrics({ name: "events" })).toMatchObject([{ count: 1, sum: 2 }]);
		store.close();
		store.counter("late").add(10);
		expect(() => store.ingest({})).toThrow(/closed/);
	} finally {
		connection.close();
	}
});

test("releases a failed database initialization before the next attempt", () => {
	const path = database();
	const db = new DatabaseSync(path);
	try {
		db.exec("CREATE TABLE tome_telemetry_spans(id INTEGER)");
		expect(() => new SqliteTelemetryContext(path)).toThrow(/trace/);
		db.exec("DROP TABLE tome_telemetry_spans");
	} finally {
		db.close();
	}
	using store = new SqliteTelemetryContext(path);
	store.flush();
});
