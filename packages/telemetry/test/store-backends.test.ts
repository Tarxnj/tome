import { expectPresent } from "../../../test/expect-present.ts";
import { afterEach, describe, expect, test, vi } from "vitest";
import { InMemoryTelemetryContext, type TelemetryStore } from "../src/index.ts";
import { SqliteTelemetryContext } from "../src/sqlite.ts";

afterEach(() => vi.restoreAllMocks());

describe.each(["memory", "sqlite"])("%s telemetry store", (backend) => {
	const opened: SqliteTelemetryContext[] = [];
	function createRecorder() {
		if (backend === "memory") return new InMemoryTelemetryContext();
		const store = new SqliteTelemetryContext(":memory:");
		opened.push(store);
		return store;
	}
	afterEach(() => {
		for (const store of opened.splice(0)) store.close();
	});
	test("queries expose a finished child while its parent is still running", async () => {
		const recorder = createRecorder();
		const childFinished = Promise.withResolvers<void>(),
			releaseParent = Promise.withResolvers<void>();
		const running = recorder.startSpan({ name: "parent" }, async (parent) => {
			await parent.startSpan({ name: "child" }, () => {});
			childFinished.resolve();
			await releaseParent.promise;
		});
		try {
			await childFinished.promise;
			const first = (await recorder.findTraces()).traces;
			expect(first).toHaveLength(1);
			const trace = expectPresent(first[0]);
			expect(trace.spans.map((span) => span.name)).toEqual(["child"]);
			expect(expectPresent(trace.spans[0]).parentId).toBe(trace.traceId);
			releaseParent.resolve();
			await running;
			expect((await recorder.getTrace(trace.traceId))?.spans.map((span) => span.name)).toEqual(["parent", "child"]);
		} finally {
			releaseParent.resolve();
			await running;
		}
	});

	test("trace pages retain whole traces with tied timestamps and detached snapshots", async () => {
		const now = vi.spyOn(Date, "now").mockReturnValue(10000);
		const clock = vi.spyOn(performance, "now").mockReturnValue(0);
		const recorder = createRecorder();
		for (let i = 0; i < 7; i++) {
			now.mockReturnValue(10000);
			clock.mockReturnValue(0);
			await recorder.startSpan({ name: "request", attributes: { index: i } }, async (parent) => {
				parent.addEvent("sent", { labels: ["initial"] });
				now.mockReturnValue(10001);
				clock.mockReturnValue(1);
				await parent.startSpan({ name: "parse" }, () => {});
			});
		}
		const all = await recorder.findTraces({ limit: 100 });
		expect(all.traces.map((trace) => trace.spans.map((span) => span.name))).toEqual(
			Array.from({ length: 7 }, () => ["request", "parse"]),
		);
		expect(all.traces.map((trace) => trace.spans.map((span) => span.startedMs))).toEqual(
			Array.from({ length: 7 }, () => [10000, 10001]),
		);
		const ids: string[] = [];
		let cursor: string | undefined;
		do {
			const page = await recorder.findTraces({ limit: 2, ...(cursor !== undefined && { cursor }) });
			ids.push(...page.traces.map((trace) => trace.traceId));
			cursor = page.cursor;
		} while (cursor);
		expect(ids).toEqual(all.traces.map((trace) => trace.traceId));
		expect(new Set(ids).size).toBe(7);
		const first = expectPresent(all.traces[0]);
		expectPresent(first.spans[0]).attributes.index = -1;
		expectPresent(expectPresent(first.spans[0]).events[0]).attributes.labels = ["edited"];
		expect((await recorder.getTrace(first.traceId))?.spans[0]?.attributes.index).not.toBe(-1);
		expect((await recorder.getTrace(first.traceId))?.spans[0]?.events[0]?.attributes.labels).toEqual(["initial"]);
	});

	test("queries match typed attributes on the same settled span", async () => {
		const now = vi.spyOn(Date, "now").mockReturnValue(10000);
		let tick = 0;
		vi.spyOn(performance, "now").mockImplementation(() => ++tick / 1000);
		const recorder = createRecorder();
		const gate = Promise.withResolvers<void>();
		const active = recorder.startSpan({ name: "pending" }, () => gate.promise);
		try {
			expect((await recorder.findTraces()).traces).toEqual([]);
			gate.resolve();
			await active;
			await recorder.startSpan({ name: "split" }, async (root) => {
				await root.startSpan({ name: "left", attributes: { a: true } }, () => {});
				await root.startSpan({ name: "right", attributes: { b: 2 } }, () => {});
			});
			now.mockReturnValue(20000);
			await recorder.startSpan({ name: "matched" }, async (root) => {
				await root.startSpan({ name: "child", attributes: { a: true, b: 2 } }, (span) =>
					span.setStatus({ status: "error" }),
				);
			});
			const names = async (query: Parameters<TelemetryStore["findTraces"]>[0]) =>
				(await recorder.findTraces(query)).traces.map((trace) => trace.spans[0]?.name);
			expect(await names({ attributes: { a: true, b: 2 } })).toEqual(["matched"]);
			expect(await names({ attributes: { a: 1 } })).toEqual([]);
			expect(await names({ errors: true, startMin: 20000, startMax: 20000 })).toEqual(["matched"]);
			expect(await names({ name: "child" })).toEqual([]);
		} finally {
			gate.resolve();
			await active;
		}
	});

	test("propagation continues across recorders without turning links into parents", async () => {
		const sender = createRecorder();
		const receiver = createRecorder();
		const remote = await sender.startSpan({ name: "sender" }, (span) =>
			receiver.extract(JSON.parse(JSON.stringify(sender.inject(span)))),
		);
		await remote.startSpan({ name: "receiver" }, () => {});
		await receiver.startSpan({ name: "linked", links: [{ context: remote, attributes: { why: "work" } }] }, () => {});
		const sent = expectPresent((await sender.findTraces()).traces[0]);
		expect((await receiver.getTrace(sent.traceId))?.spans.map((span) => [span.name, span.parentId])).toEqual([
			["receiver", expectPresent(sent.spans[0]).id],
		]);
		const linked = expectPresent((await receiver.findTraces({ name: "linked" })).traces[0]);
		expect(expectPresent(linked.spans[0]).parentId).toBeUndefined();
		expect(expectPresent(linked.spans[0]).links).toEqual([
			{ traceId: sent.traceId, spanId: expectPresent(sent.spans[0]).id, attributes: { why: "work" } },
		]);
	});
});
