import { expect, it } from "vitest";
import { createSpanReporter, type FinishedSpan } from "../src/index.ts";

it("correlates nested work across independent reporters, drops late completions and preserves the caller's failure", async () => {
	let epoch = 5;
	const rows: FinishedSpan[] = [];
	const recorder = () => createSpanReporter({ epoch: () => epoch, report: (_, span) => rows.push(span) });
	const first = recorder();
	const carrier = await first.startSpan({ name: "submit" }, (span) => {
		span.setAttributes({ "run.id": "host" });
		return first.propagation.inject(span);
	});
	const second = recorder();
	const failure = new Error("redacted");
	await expect(
		second.propagation.extract(carrier).startSpan({ name: "other worker" }, async (span) => {
			await span.startSpan({ name: "tool" }, () => 42);
			throw failure;
		}),
	).rejects.toBe(failure);
	const [submit, tool, worker] = rows;
	expect(submit?.attributes).toEqual({ "run.id": "host" });
	expect(worker?.parent).toBe(submit?.id);
	expect(tool?.parent).toBe(worker?.id);
	expect(worker?.trace).toBe(submit?.trace);
	expect(worker?.outcome).toBe("error");
	expect(JSON.stringify(rows)).not.toContain("redacted");
	await first.startSpan({ name: "late" }, () => {
		epoch++;
	});
	epoch = 0;
	await first.startSpan({ name: "off" }, () => null);
	expect(rows).toHaveLength(3);
});

it("keeps a reporter's capabilities available to nested work while recording is off", async () => {
	let epoch = 1;
	const reports: FinishedSpan[] = [];
	const recorder = createSpanReporter({ epoch: () => epoch, report: (_, span) => reports.push(span) });
	const carrier = await recorder.startSpan({ name: "submit" }, (span) => recorder.propagation.inject(span));
	const parent = recorder.propagation.extract(carrier);
	epoch = 0;
	const forwarded = await parent.startSpan({ name: "relay" }, (span) =>
		span.startSpan({ name: "forward" }, (child) => child.propagation?.inject(parent)),
	);
	expect(forwarded).toEqual(carrier);
	expect(reports.map((span) => span.name)).toEqual(["submit"]);
});

it("keeps the same adapter capabilities on active and settled reporter spans", async () => {
	const recorder = createSpanReporter({ epoch: () => 1, report() {} });
	const finished = await recorder.startSpan({ name: "worker" }, (span) => span);
	expect(finished.metrics).toBe(recorder.metrics);
	await finished.startSpan({ name: "late" }, (child) => {
		expect(child.metrics).toBe(recorder.metrics);
		expect(child.propagation).toBe(recorder.propagation);
	});
});

it("forwards an extracted parent through a relay without creating an extra span", async () => {
	const reports: FinishedSpan[] = [];
	const recorder = () => createSpanReporter({ epoch: () => 1, report: (_, span) => reports.push(span) });
	const sender = recorder();
	const relay = recorder();
	const receiver = recorder();
	const initial = await sender.startSpan({ name: "submit" }, (span) => sender.propagation.inject(span));
	const parent = relay.propagation.extract({ ...initial, unrelated: "private" });
	const forwarded = relay.propagation.inject(parent);
	await receiver.propagation.extract(forwarded).startSpan({ name: "work" }, () => undefined);
	expect(reports).toHaveLength(2);
	expect(reports[1]?.trace).toBe(reports[0]?.trace);
	expect(reports[1]?.parent).toBe(reports[0]?.id);
	expect(forwarded).toEqual(initial);
	expect(forwarded).not.toBe(relay.propagation.inject(parent));
	expect(relay.propagation.inject(relay.propagation.extract({}))).toBeUndefined();
});

it("treats delivery failures as diagnostic failures and does not accept arbitrary remote fields", async () => {
	const issues: unknown[] = [];
	const recorder = createSpanReporter({
		epoch: () => 7,
		report: (_, event) => {
			issues.push(event);
			throw Error("full");
		},
		onError: (e) => issues.push(e),
	});
	const result = await recorder.propagation
		.extract({ "tome.trace": "not-valid", "tome.parent": "secret" })
		.startSpan({ name: "start" }, () => 44);
	expect(result).toBe(44);
	expect(issues).toHaveLength(2);
	expect(issues[0]).not.toHaveProperty("parent");
	expect(issues[1]).toBeInstanceOf(Error);
});

it("allows work to run while settings are unavailable and records explicit error status on recovery", async () => {
	let available = false;
	const reported: FinishedSpan[] = [];
	const issues: unknown[] = [];
	const recorder = createSpanReporter({
		epoch() {
			if (!available) throw new Error("settings unavailable");
			return 1;
		},
		report: (_, event) => reported.push(event),
		onError: (error) => issues.push(error),
	});
	expect(await recorder.startSpan({ name: "during outage" }, () => 7)).toBe(7);
	expect(issues).toHaveLength(1);
	available = true;
	await recorder.startSpan({ name: "handled failure" }, (span) => span.setStatus({ status: "error" }));
	expect(reported).toEqual([expect.objectContaining({ outcome: "error", name: "handled failure" })]);
});

it("keeps completed reports independent of arrays and later writes through a retained span", async () => {
	const reports: FinishedSpan[] = [];
	const labels = ["old"];
	const reporter = createSpanReporter({ epoch: () => 1, report: (_, info) => reports.push(info) });
	const retained = await reporter.startSpan({ name: "task", attributes: { labels } }, (span) => {
		span.setAttributes({ stage: "build", attempts: [1] });
		return span;
	});
	labels.push("changed");
	retained.setAttributes({ stage: "late" });
	retained.setStatus({ status: "error" });
	expect(reports[0]?.outcome).toBe("ok");
	expect(reporter.propagation.inject(reporter)).toBeUndefined();
	expect(reports[0]?.attributes).toEqual({ labels: ["old"], stage: "build", attempts: [1] });
});

it("reports asynchronous sink errors even when the error observer rejects", async () => {
	const cause = new Error("upload cancelled");
	const issues: unknown[] = [];
	const reporter = createSpanReporter({
		epoch: () => 1,
		async report() {
			throw cause;
		},
		async onError(error) {
			issues.push(error);
			throw new Error("error reporting failed");
		},
	});
	expect(await reporter.startSpan({ name: "submit" }, () => 12)).toBe(12);
	await new Promise((resolve) => setImmediate(resolve));
	expect(issues).toEqual([cause]);
});

it("runs late children without recording them, even after the recorder restarts", async () => {
	let epoch = 1;
	const reports: FinishedSpan[] = [];
	const reporter = createSpanReporter({ epoch: () => epoch, report: (_, event) => reports.push(event) });
	const finished = await reporter.startSpan({ name: "finished" }, (span) => span);
	epoch++;
	const result = await finished.startSpan({ name: "late" }, (child) => {
		expect(child.propagation).toBe(reporter.propagation);
		return 42;
	});
	expect(result).toBe(42);
	expect(reports.map((span) => span.name)).toEqual(["finished"]);
	finished.setAttributes({
		get ignored(): string {
			throw new Error("Already finished");
		},
	});
});

it("keeps the starting name and explicit status when the application rejects", async () => {
	const reports: FinishedSpan[] = [];
	const reporter = createSpanReporter({ epoch: () => 1, report: (_, event) => reports.push(event) });
	const options = { name: "job" };
	const reason = new Error("cancelled");
	await expect(
		reporter.startSpan(options, (span) => {
			options.name = "next";
			span.setStatus({ status: "ok" });
			throw reason;
		}),
	).rejects.toBe(reason);
	expect(reports).toMatchObject([{ name: "job", outcome: "ok" }]);
});
