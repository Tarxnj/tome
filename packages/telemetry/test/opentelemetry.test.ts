import { context, trace, SpanStatusCode, ROOT_CONTEXT } from "@opentelemetry/api";
import { expect, test, vi } from "vitest";
import { createOpenTelemetry } from "../src/opentelemetry.ts";

test("telemetry keeps application results, span status and errors with a real API tracer", async () => {
	const tracer = trace.getTracer("local-test");
	const start = vi.spyOn(tracer, "startSpan");
	const telemetry = createOpenTelemetry({ tracer });
	const base = telemetry.propagation?.extract({}) ?? telemetry;
	const attrs = { channel: "local", enabled: true, size: 3, labels: ["one", "two"], skip: undefined };
	try {
		const value = await base.startSpan({ name: "parent", attributes: attrs }, async (parent) => {
			parent.addEvent("queued", attrs);
			parent.setAttributes(attrs);
			expect(telemetry.propagation?.inject(parent)).toBeUndefined();
			telemetry.metrics?.counter("calls").add(1, attrs);
			telemetry.metrics?.upDownCounter("busy").add(-1);
			telemetry.metrics?.histogram("duration", { boundaries: [1, 3] }).record(2, attrs, parent);
			return parent.startSpan(
				{ name: "child", links: [{ context: parent }, { context: telemetry }] },
				async (child) => {
					child.addLink({ context: parent });
					child.setStatus({ status: "ok" });
					return 42;
				},
			);
		});
		expect(value).toBe(42);
		expect(start.mock.calls[1]?.[1]?.links).toHaveLength(1);
		expect(start.mock.calls[0]?.[1]?.attributes).not.toHaveProperty("skip");
		const ended = tracer.startSpan("failed");
		const status = vi.spyOn(ended, "setStatus");
		const end = vi.spyOn(ended, "end");
		start.mockReturnValueOnce(ended);
		const failure = new Error("operation failed");
		await expect(
			telemetry.startSpan({ name: "failed" }, () => {
				throw failure;
			}),
		).rejects.toBe(failure);
		expect(status).toHaveBeenCalledWith({ code: SpanStatusCode.ERROR, message: failure.message });
		expect(end).toHaveBeenCalledTimes(1);
		await expect(
			createOpenTelemetry().startSpan({ name: "explicit" }, (span) => {
				span.setStatus({ status: "error", error: { name: "Remote", message: "unavailable" } });
				throw failure;
			}),
		).rejects.toBe(failure);
		expect(context.active()).toBe(ROOT_CONTEXT);
	} finally {
		vi.restoreAllMocks();
	}
});
