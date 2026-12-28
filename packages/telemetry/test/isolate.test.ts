import { expect, it, vi } from "vitest";
import {
	isolateTelemetry,
	InMemoryTelemetryContext,
	NOOP_TELEMETRY_CONTEXT,
	type TelemetryContext,
	type TelemetrySpan,
	type SpanOptions,
} from "../src/index.ts";

it("passes real parent, link and histogram identities through an isolated adapter", async () => {
	const source = new InMemoryTelemetryContext();
	const failed = vi.fn();
	const guarded = isolateTelemetry(source, failed);
	const parent = await guarded.startSpan({ name: "turn" }, (span) => span);
	const trace = guarded.propagation?.inject(parent);
	expect(trace).toEqual(source.getSpans()[0]?.context);
	const rawParent = await source.startSpan({ name: "external" }, (span) => span);
	expect(guarded.propagation?.inject(rawParent)).toEqual(source.getSpans()[1]?.context);
	await guarded.propagation?.extract(trace).startSpan({ name: "resume", links: [{ context: parent }] }, (span) => {
		expect(span.metrics).toBe(guarded.metrics);
		expect(span.propagation).toBe(guarded.propagation);
		span.setAttributes({ selected: true });
		span.addEvent("continued");
		span.setStatus({ status: "ok" });
		span.addLink({ context: parent });
		span.metrics?.upDownCounter("depth").add(1);
		span.metrics?.histogram("latency").record(1, {}, span);
	});
	const [, , resumed] = source.getSpans();
	expect(resumed?.parentContext).toEqual(trace);
	expect(resumed?.links.map((l) => l.context)).toEqual([trace, trace]);
	expect(resumed?.events[0]?.name).toBe("continued");
	expect(resumed?.attributes).toEqual({ selected: true });
	expect(source.getMetrics()[1]?.context).toEqual(resumed?.context);
	expect(failed).not.toHaveBeenCalled();
});

it("preserves one callback, its failure and late completion when a driver misbehaves", async () => {
	const broken = new Error("driver failed");
	let again: (() => Promise<unknown>) | undefined;
	const adapter: TelemetryContext = {
		async startSpan<T>(_info: SpanOptions, callback: (span: TelemetrySpan) => T | Promise<T>) {
			again = async () => callback(NOOP_TELEMETRY_CONTEXT);
			// A context manager may throw while exiting before the user's operation settles.
			void callback(NOOP_TELEMETRY_CONTEXT);
			throw broken;
		},
	};
	const reported = vi.fn(() => {
		throw new Error("observer failed");
	});
	const guarded = isolateTelemetry(adapter, reported);
	const perform = vi.fn(async () => ({ count: 1 }));
	const result = await guarded.startSpan({ name: "step" }, perform);
	expect(await again?.()).toBe(result);
	expect(perform).toHaveBeenCalledTimes(1);
	expect(reported).toHaveBeenCalledExactlyOnceWith(broken, "startSpan");
	const original = new Error("write failed");
	await expect(
		guarded.startSpan({ name: "step" }, async () => {
			throw original;
		}),
	).rejects.toBe(original);
	expect(reported).toHaveBeenCalledTimes(1);
});

it("runs uninstrumented if tracing fails on entry and ignores a later callback from that driver", async () => {
	let delayed: (() => unknown) | undefined;
	const adapter: TelemetryContext = {
		async startSpan(_info, callback) {
			delayed = () => callback(NOOP_TELEMETRY_CONTEXT);
			throw new Error("offline");
		},
	};
	const perform = vi.fn(() => 17);
	const safe = isolateTelemetry(adapter, () => {});
	expect(await safe.startSpan({ name: "write" }, perform)).toBe(17);
	expect(await delayed?.()).toBe(17);
	expect(perform).toHaveBeenCalledTimes(1);
});

it("runs the work once when an adapter reenters before the callback returns", async () => {
	let reenter: (() => unknown) | undefined;
	let again: unknown;
	const context = isolateTelemetry(
		{
			async startSpan(_options, callback) {
				reenter = () => callback(NOOP_TELEMETRY_CONTEXT);
				return callback(NOOP_TELEMETRY_CONTEXT);
			},
		},
		() => {},
	);
	let writes = 0;
	const pending = context.startSpan({ name: "job" }, () => {
		writes++;
		if (writes === 1) again = reenter?.();
		return { writes };
	});
	expect(writes).toBe(1);
	expect(await again).toBe(await pending);
});

it("reports a rejected observer write without waiting on the error listener", async () => {
	const sink = new Error("disk offline");
	const failures = vi.fn(async (_reason: unknown, _where: string) => {
		throw new Error("bad logger");
	});
	const adapter: TelemetryContext = {
		async startSpan(_options, callback) {
			return callback({
				...NOOP_TELEMETRY_CONTEXT,
				async addEvent() {
					throw sink;
				},
			});
		},
	};
	const traced = isolateTelemetry(adapter, failures);
	expect(
		await traced.startSpan({ name: "update" }, (span) => {
			span.addEvent("sent");
			return 17;
		}),
	).toBe(17);
	await new Promise((resolve) => setImmediate(resolve));
	expect(failures).toHaveBeenCalledExactlyOnceWith(sink, "addEvent");
});

it("observes application failure while a driver delays its own failure", async () => {
	const original = new Error("request failed");
	const context = isolateTelemetry(
		{
			async startSpan(_info, callback) {
				void callback(NOOP_TELEMETRY_CONTEXT);
				await new Promise<void>((resolve) => setImmediate(resolve));
				throw new Error("recorder failed");
			},
		},
		() => {},
	);
	await expect(context.startSpan({ name: "job" }, () => Promise.reject(original))).rejects.toBe(original);
});

it("preserves a disabled recorder and starts a fresh trace if extracting a parent fails", async () => {
	const failed = vi.fn();
	expect(isolateTelemetry(NOOP_TELEMETRY_CONTEXT, failed)).toBe(NOOP_TELEMETRY_CONTEXT);
	const source = new InMemoryTelemetryContext();
	const reason = new Error("invalid carrier");
	vi.spyOn(source, "extract").mockImplementationOnce(() => {
		throw reason;
	});
	const recorder = isolateTelemetry(source, failed);
	const root = recorder.propagation?.extract({});
	expect(root).toBe(recorder);
	await root?.startSpan({ name: "continued" }, () => true);
	expect(source.getSpans()[0]?.parentContext).toBeNull();
	expect(failed).toHaveBeenCalledExactlyOnceWith(reason, "extract");
});
