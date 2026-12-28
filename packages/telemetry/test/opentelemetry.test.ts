import { context, metrics, propagation, trace, SpanStatusCode, ROOT_CONTEXT } from "@opentelemetry/api";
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

test("settled spans run later callbacks with the same capabilities without sending them to the tracer", async () => {
	const tracer = trace.getTracer("late-work");
	const start = vi.spyOn(tracer, "startSpan");
	const telemetry = createOpenTelemetry({ tracer });
	try {
		const parent = await telemetry.startSpan({ name: "finished" }, (span) => span);
		const result = await parent.startSpan({ name: "late" }, (child) => {
			expect(child.metrics).toBe(telemetry.metrics);
			expect(child.propagation).toBe(telemetry.propagation);
			return child.startSpan({ name: "later" }, () => 7);
		});
		expect(result).toBe(7);
		expect(start).toHaveBeenCalledOnce();
		const bad = {
			get value(): string {
				throw new Error("late read");
			},
		};
		parent.addEvent("ignored", bad);
		parent.setAttributes(bad);
		parent.addLink({ context: parent, attributes: bad });
		parent.setStatus({ status: "ok" });
	} finally {
		start.mockRestore();
	}
});

test("forwards prototype-named attributes as own properties without retaining mutable arrays", async () => {
	const tracer = trace.getTracer("keys");
	const start = vi.spyOn(tracer, "startSpan");
	try {
		const labels = ["first"];
		const attributes = { ["__proto__"]: labels, constructor: "event" };
		await createOpenTelemetry({ tracer }).startSpan({ name: "attr", attributes }, () => {});
		labels.push("late");
		const sent = start.mock.calls[0]?.[1]?.attributes;
		expect(Object.keys(sent ?? {})).toEqual(["__proto__", "constructor"]);
		expect(sent?.__proto__).toEqual(["first"]);
	} finally {
		start.mockRestore();
	}
});

test("preserves rejection values that cannot be converted to strings", async () => {
	const reason: unknown = Object.create(null);
	await expect(createOpenTelemetry().startSpan({ name: "opaque" }, () => Promise.reject(reason))).rejects.toBe(reason);
});

test("keeps foreign links, carriers and exemplars separate from the ambient span", async () => {
	const tracer = trace.getTracer("links");
	const ambient = trace.setSpan(ROOT_CONTEXT, tracer.startSpan("ambient"));
	const meter = metrics.getMeter("measurements");
	const histogram = meter.createHistogram("duration");
	const record = vi.spyOn(histogram, "record");
	vi.spyOn(meter, "createHistogram").mockReturnValue(histogram);
	vi.spyOn(context, "active").mockReturnValue(ambient);
	const inject = vi.spyOn(propagation, "inject");
	const start = vi.spyOn(tracer, "startSpan");
	try {
		const telemetry = createOpenTelemetry({ tracer, meter });
		const foreign = createOpenTelemetry();
		await telemetry.startSpan({ name: "op", links: [{ context: foreign }] }, () => {});
		expect(start.mock.calls[0]?.[1]?.links).toHaveLength(0);
		expect(telemetry.propagation?.inject(foreign)).toBeUndefined();
		expect(inject).not.toHaveBeenCalled();
		const duration = telemetry.metrics?.histogram("duration");
		duration?.record(2, {}, foreign);
		duration?.record(3);
		expect(record.mock.calls[0]?.[2]).toBe(ROOT_CONTEXT);
		expect(record.mock.calls[1]?.[2]).toBe(ambient);
	} finally {
		vi.restoreAllMocks();
	}
});

test.each(["startSpan", "setStatus", "end"])(
	"a failing tracer %s preserves callback results and errors",
	async (method) => {
		const tracer = trace.getTracer("unstable");
		const span = tracer.startSpan("work");
		const failed = () => {
			throw new Error("recorder unavailable");
		};
		const start = vi.spyOn(tracer, "startSpan");
		try {
			if (method === "startSpan") start.mockImplementation(failed);
			else {
				start.mockReturnValue(span);
				if (method === "end") vi.spyOn(span, "end").mockImplementation(failed);
				else vi.spyOn(span, "setStatus").mockImplementation(failed);
			}
			const telemetry = createOpenTelemetry({ tracer });
			const original = new Error("application failure");
			const callback = vi.fn(() => 42);
			await expect(telemetry.startSpan({ name: "work" }, callback)).resolves.toBe(42);
			expect(callback).toHaveBeenCalledOnce();
			await expect(telemetry.startSpan({ name: "next" }, () => Promise.reject(original))).rejects.toBe(original);
		} finally {
			vi.restoreAllMocks();
		}
	},
);

test("a meter failure cannot change the work reported by a span", async () => {
	const meter = metrics.getMeter("failing-metrics");
	const histogram = meter.createHistogram("latency");
	const busy = meter.createUpDownCounter("busy");
	const fail = () => {
		throw new Error("instrument unavailable");
	};
	try {
		vi.spyOn(busy, "add").mockImplementation(fail);
		vi.spyOn(meter, "createUpDownCounter").mockReturnValue(busy);
		vi.spyOn(histogram, "record").mockImplementation(fail);
		vi.spyOn(meter, "createHistogram").mockReturnValue(histogram);
		vi.spyOn(meter, "createCounter").mockImplementation(fail);
		const telemetry = createOpenTelemetry({ meter });
		await expect(
			telemetry.startSpan({ name: "record" }, (span) => {
				span.metrics?.counter("requests").add(1);
				span.metrics?.upDownCounter("busy").add(-1);
				span.metrics?.histogram("latency").record(20);
				return "accepted";
			}),
		).resolves.toBe("accepted");
	} finally {
		vi.restoreAllMocks();
	}
});

test("a broken propagator cannot leak a partial carrier or prevent local work", async () => {
	const telemetry = createOpenTelemetry();
	const codec = telemetry.propagation;
	if (!codec) throw new Error("Missing propagation");
	try {
		vi.spyOn(propagation, "inject").mockImplementation(() => {
			throw new Error("injection failed");
		});
		vi.spyOn(propagation, "extract").mockImplementation(() => {
			throw new Error("extraction failed");
		});
		const span = await telemetry.startSpan({ name: "root" }, (child) => child);
		expect(codec.inject(span)).toBeUndefined();
		expect(await codec.extract({}).startSpan({ name: "work" }, () => 3)).toBe(3);
	} finally {
		vi.restoreAllMocks();
	}
});

test.each(["entry", "exit"])("a context manager failure on %s still runs work synchronously once", async (phase) => {
	const failed = new Error("context failed");
	const original = new Error("application failed");
	const callback = vi.fn(() => {
		throw original;
	});
	try {
		vi.spyOn(context, "with").mockImplementation((_active, run, receiver, ...args) => {
			if (phase === "exit") run.apply(receiver, args);
			throw failed;
		});
		const result = createOpenTelemetry().startSpan({ name: "work" }, callback);
		expect(callback).toHaveBeenCalledOnce();
		await expect(result).rejects.toBe(original);
	} finally {
		vi.restoreAllMocks();
	}
});

test("failed event and status writes leave the application error available for recording", async () => {
	const tracer = trace.getTracer("unstable-writes");
	const span = tracer.startSpan("work");
	const fail = () => {
		throw new Error("unavailable");
	};
	const error = new Error("failed work");
	try {
		vi.spyOn(tracer, "startSpan").mockReturnValue(span);
		vi.spyOn(span, "addEvent").mockImplementation(fail);
		vi.spyOn(span, "setAttributes").mockImplementation(fail);
		vi.spyOn(span, "addLink").mockImplementation(fail);
		const status = vi.spyOn(span, "setStatus").mockImplementationOnce(fail);
		await expect(
			createOpenTelemetry({ tracer }).startSpan({ name: "work" }, (child) => {
				child.addEvent("begin");
				child.setAttributes({ n: 1 });
				child.addLink({ context: child });
				child.setStatus({ status: "ok" });
				throw error;
			}),
		).rejects.toBe(error);
		expect(status).toHaveBeenLastCalledWith({ code: SpanStatusCode.ERROR, message: error.message });
	} finally {
		vi.restoreAllMocks();
	}
});

test("a span that cannot be attached is ended once and work proceeds without a span", async () => {
	const tracer = trace.getTracer("local-test");
	const span = tracer.startSpan("attach");
	try {
		vi.spyOn(tracer, "startSpan").mockReturnValue(span);
		const end = vi.spyOn(span, "end");
		vi.spyOn(trace, "setSpan").mockImplementationOnce(() => {
			throw new Error("Context unavailable");
		});
		const work = vi.fn(() => 42);
		expect(await createOpenTelemetry({ tracer }).startSpan({ name: "work" }, work)).toBe(42);
		expect(work).toHaveBeenCalledOnce();
		expect(end).toHaveBeenCalledOnce();
	} finally {
		vi.restoreAllMocks();
	}
});

test.each(["entry", "callback"])("a repeated SDK callback during %s cannot repeat application work", async (phase) => {
	let repeat: (() => unknown) | undefined;
	let calls = 0;
	const manager = vi.spyOn(context, "with").mockImplementation((_active, run, receiver, ...args) => {
		repeat = () => run.apply(receiver, args);
		if (phase === "entry") throw new Error("context unavailable");
		return run.apply(receiver, args);
	});
	try {
		const result = createOpenTelemetry().startSpan({ name: "save" }, () => {
			if (++calls === 1 && phase === "callback") repeat?.();
			return calls;
		});
		expect(calls).toBe(1);
		expect(await result).toBe(1);
		expect(await repeat?.()).toBe(1);
		expect(calls).toBe(1);
	} finally {
		manager.mockRestore();
	}
});

test("propagates the new span even if the ambient context is unavailable", async () => {
	const tracer = trace.getTracer("isolated");
	const span = tracer.startSpan("operation");
	const start = vi.spyOn(tracer, "startSpan").mockReturnValue(span);
	const status = vi.spyOn(span, "setStatus");
	const meter = metrics.getMeter("local");
	const histogram = vi.spyOn(meter, "createHistogram");
	try {
		vi.spyOn(context, "active").mockImplementation(() => {
			throw new Error("no context");
		});
		vi.spyOn(propagation, "inject").mockImplementation((_, carrier) => {
			if (typeof carrier === "object" && carrier) Object.assign(carrier, { traceparent: "current" });
		});
		const reporter = createOpenTelemetry({ tracer, meter });
		const carrier = await reporter.startSpan({ name: "operation" }, (child) => {
			child.setStatus({ status: "error" });
			reporter.metrics?.histogram("queue", { unit: "ms", description: "Time in queue" }).record(4, {}, child);
			return reporter.propagation?.inject(child);
		});
		expect(carrier).toEqual({ traceparent: "current" });
		expect(start.mock.calls[0]?.[2]).toBe(ROOT_CONTEXT);
		expect(status).toHaveBeenCalledExactlyOnceWith({ code: SpanStatusCode.ERROR });
		expect(histogram).toHaveBeenCalledWith("queue", { unit: "ms", description: "Time in queue" });
	} finally {
		vi.restoreAllMocks();
	}
});
