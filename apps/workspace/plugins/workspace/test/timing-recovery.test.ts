import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it, onTestFinished, vi } from "vitest";
import { LocalDiagnostics } from "../server/local-diagnostics.js";
import { stepTelemetry } from "../server/step-timing.js";

function recording() {
	const data = mkdtempSync(join(tmpdir(), "tome-timings-"));
	let log = new LocalDiagnostics(data);
	log.setEnabled(true);
	const peer = new DatabaseSync(join(data, "diagnostics.sqlite"));
	onTestFinished(() => {
		peer.close();
		log.close();
		rmSync(data, { recursive: true });
	});
	return {
		log,
		peer,
		reopen() {
			log.close();
			log = new LocalDiagnostics(data);
			return log;
		},
	};
}

function span(activity: string) {
	return {
		name: "tome.agent.step",
		attributes: { "step.key": "private-step", "run.id": "private-run", attempt: 2, activity },
	};
}

it("preserves step results and limits saved labels to known activities", async () => {
	const { log } = recording();
	const labels = {
		"turn.pollDeferred": "Wait for model",
		"signal.checkBuffered": "Check signals",
		"turn.cancelDeferred": "Cancel",
		"compaction.select": "Choose context",
		"compaction.summarize": "Summarize",
		"compaction.commit": "Save summary",
		"compaction.fail": "Summary cleanup",
		"private-activity": "Agent step",
	};
	for (const [activity, label] of Object.entries(labels)) {
		expect(
			await log.telemetry.startSpan(span(activity), (handle) => {
				handle.setStatus({ status: "error", error: { name: "failure", message: "private-error" } });
				return 42;
			}),
		).toBe(42);
		expect(log.snapshot().entries[0]).toMatchObject({ activity: label, outcome: "error" });
	}
	expect(JSON.stringify(log.snapshot())).not.toContain("private");
	const off = log.subscribe(() => {
		throw Error("listener disconnected");
	});
	const updated = vi.fn();
	log.subscribe(updated);
	log.clear();
	off();
	expect(updated).toHaveBeenCalledWith(log.epoch);
	const recorder = stepTelemetry(
		() => log.epoch,
		() => {
			throw Error("delivery interrupted");
		},
	);
	expect(await recorder.startSpan(span("tool.exec"), () => 11)).toBe(11);
	expect(log.snapshot().count).toBe(0);
});

it.each(["record", "clear", "prune"])(
	"stops recording after SQLite contention during %s and recovers on reopen",
	async (operation) => {
		vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
		try {
			const { log, peer, reopen } = recording();
			peer.exec("BEGIN IMMEDIATE");
			if (operation === "record") {
				expect(await log.telemetry.startSpan(span("tool.exec"), () => 8)).toBe(8);
			} else if (operation === "clear") {
				expect(() => log.clear()).toThrow(expect.objectContaining({ status: 503 }));
			} else {
				vi.advanceTimersByTime(3600000);
				expect(log.epoch).toBe(0);
			}
			expect(() => log.snapshot()).toThrow(expect.objectContaining({ status: 503 }));
			expect(log.epoch).toBe(0);
			peer.exec("ROLLBACK");
			expect(reopen().snapshot()).toEqual({ enabled: true, count: 0, entries: [] });
		} finally {
			vi.useRealTimers();
		}
	},
);

it("allows clearing unreadable timings after restart", async () => {
	const { log, peer, reopen } = recording();
	peer.prepare("INSERT INTO timings(stamp,entry) VALUES(?,?)").run(Date.now(), "{invalid");
	expect(() => log.snapshot()).toThrow(expect.objectContaining({ status: 503 }));
	const next = reopen();
	next.clear();
	await next.telemetry.startSpan(span("turn.prepare"), () => 9);
	expect(next.snapshot()).toMatchObject({ count: 1, entries: [{ activity: "Prepare" }] });
});

it("rejects late worker reports after clearing and reopening an enabled host", async () => {
	const { reopen } = recording();
	const first = reopen();
	await first.telemetry.startSpan(span("turn.callModel"), () => 1);
	const delayed = first.snapshot().entries[0];
	if (!delayed) throw new Error("Expected recorded sample");
	const stale = first.epoch;
	first.clear();
	const next = reopen();
	next.record(stale, delayed);
	expect(next.snapshot()).toEqual({ enabled: true, count: 0, entries: [] });
});
