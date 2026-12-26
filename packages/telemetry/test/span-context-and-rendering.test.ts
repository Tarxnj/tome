import { expectPresent } from "../../../test/expect-present.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { InMemoryTelemetryContext, type StoredSpan } from "../src/index.ts";
import { renderTrace } from "../src/render.ts";

afterEach(() => vi.restoreAllMocks());

describe("span context and rendering", () => {
	it("treats non-numeric same-scope span carriers as null parentId rather than NaN and rejects empty carrier fields", async () => {
		const recorder = new InMemoryTelemetryContext();
		let scope = "";
		await recorder.startSpan({ name: "seed" }, (span) => {
			scope = recorder.inject(span)?.["tome-memory-scope"] ?? "";
		});
		expect(scope).not.toBe("");
		for (const badSpan of ["not-a-number", "0", "1.5", "-3"]) {
			await recorder
				.extract({
					"tome-memory-scope": scope,
					"tome-memory-span": badSpan,
					"tome-memory-trace": "trace-bad",
				})
				.startSpan({ name: `child-${badSpan}` }, () => {});
		}
		const children = recorder.getSpans().filter((span) => span.name.startsWith("child-"));
		expect(children).toHaveLength(4);
		for (const child of children) {
			expect(child.parentId).toBeNull();
		}

		for (const emptyCarrier of [
			{ "tome-memory-scope": "", "tome-memory-span": "1", "tome-memory-trace": "t" },
			{ "tome-memory-scope": scope, "tome-memory-span": "", "tome-memory-trace": "t" },
			{ "tome-memory-scope": scope, "tome-memory-span": "1", "tome-memory-trace": "" },
		]) {
			await recorder.extract(emptyCarrier).startSpan({ name: "empty-carrier-root" }, () => {});
		}
		const roots = recorder.getSpans().filter((span) => span.name === "empty-carrier-root");
		expect(roots).toHaveLength(3);
		for (const root of roots) {
			expect(root.parentContext).toBeNull();
		}
	});

	it("orders equal-timestamp spans numerically within a trace so span 10 does not precede root span 2", async () => {
		vi.spyOn(performance, "now").mockReturnValue(0);
		vi.spyOn(Date, "now").mockReturnValue(10_000);
		const recorder = new InMemoryTelemetryContext();
		await recorder.startSpan({ name: "first-trace" }, () => {});
		let targetTraceId = "";
		await recorder.startSpan({ name: "root-two" }, async (root) => {
			targetTraceId = expectPresent(expectPresent(recorder.inject(root))["tome-memory-trace"]);
			for (let i = 0; i < 9; i++) {
				await root.startSpan({ name: `child-${i}` }, () => {});
			}
		});
		const trace = await recorder.getTrace(targetTraceId);
		expect(trace?.spans[0]?.name).toBe("root-two");
		const found = await recorder.findTraces({ name: "root-two" });
		expect(found.traces.map((t) => t.traceId)).toEqual([targetTraceId]);
	});

	it("omits undefined span attributes and escapes C1 control codes in rendered attribute values", () => {
		const span: StoredSpan = {
			id: "s1",
			traceId: "t1",
			name: "op",
			startedMs: 0,
			endedMs: 5,
			attributes: { omitted: undefined, csi: "ok\u009b31mred\u007f" },
			events: [],
			links: [],
			status: { status: "ok" },
		};
		const rendered = renderTrace([span]);
		expect(rendered).not.toContain("omitted=");
		expect(rendered).not.toContain("\u009b");
		expect(rendered).not.toContain("\u007f");
		expect(rendered).toContain("\\u009b");
		expect(rendered).toContain("\\u007f");
	});
});
