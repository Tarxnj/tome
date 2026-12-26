import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { SqliteRecorder } from "@tome/spine/diagnostics/node";
import { readSchema } from "@tome/spine/schema";
import { Type } from "typebox";
import { afterEach, expect, it, vi } from "vitest";

const schema = Type.Object({ at: Type.Integer(), sample: Type.Array(Type.Number()) }, { additionalProperties: false });
const parse = (raw: unknown) => readSchema(schema, raw);
const roots: string[] = [];
function file() {
	const root = mkdtempSync(join(tmpdir(), "tome-recorder-"));
	roots.push(root);
	return join(root, "report.sqlite");
}
afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	for (const root of roots.splice(0)) rmSync(root, { recursive: true });
});
it("records only during an opted-in epoch, bounds history, and forgets across reopen", async () => {
	const path = file();
	const open = () => new SqliteRecorder(path, parse, { maxEntries: 2, reportSize: 1, maxAgeMs: 10000 });
	const recorder = open();
	const epochs: number[] = [];
	try {
		recorder.record(0, { at: Date.now(), sample: [0] });
		expect(recorder.snapshot().enabled).toBe(false);
		expect(existsSync(path)).toBe(false);
		const unsubscribe = recorder.subscribe((epoch) => epochs.push(epoch));
		recorder.setEnabled(true);
		const epoch = recorder.epoch;
		recorder.record(epoch, { at: Date.now() - 20000, sample: [1] });
		recorder.record(epoch, { at: 0.5, sample: [] });
		expect(recorder.snapshot().entries).toEqual([]);
		const sample = [2];
		recorder.record(epoch, { at: Date.now() + 5000, sample });
		recorder.setEnabled(true);
		expect(recorder.epoch).toBe(epoch);
		sample.push(3);
		await new Promise<void>((resolve) => setImmediate(resolve));
		expect(recorder.snapshot().entries[0]?.sample).toEqual([2]);
		recorder.clear();
		unsubscribe();
		recorder.record(epoch, { at: Date.now(), sample: [4] });
		expect(recorder.snapshot().count).toBe(0);
		for (const n of [5, 6, 7]) recorder.record(recorder.epoch, { at: Date.now(), sample: [n] });
		expect(recorder.snapshot()).toMatchObject({ count: 2, entries: [{ sample: [6] }] });
		expect(recorder.history().map((s) => s.sample)).toEqual([[6], [5]]);
		recorder.record(recorder.epoch, { at: Date.now(), sample: [8] });
	} finally {
		recorder.close();
	}
	expect(epochs).toHaveLength(2);
	const again = open();
	try {
		expect(again.snapshot()).toMatchObject({ count: 2, entries: [{ sample: [8] }] });
		again.setEnabled(false);
	} finally {
		again.close();
	}
	const disabled = open();
	try {
		expect(disabled.snapshot()).toEqual({ enabled: false, count: 0, entries: [] });
	} finally {
		disabled.close();
	}
});
it("contains storage and listener failures and refuses unsafe retention", () => {
	const path = file();
	const warnings = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	expect(() => new SqliteRecorder(path, parse, { maxAgeMs: -1 })).toThrow(RangeError);
	const broken = new SqliteRecorder(path, parse);
	mkdirSync(path);
	expect(() => broken.setEnabled(true)).toThrow(/unavailable/i);
	expect(() => new SqliteRecorder(path, parse).snapshot()).toThrow(/unavailable/i);
	for (const when of ["write", "read", "prune"]) {
		vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
		const name = file();
		const recorder = new SqliteRecorder(name, parse);
		try {
			recorder.subscribe(() => {
				throw Error("listener");
			});
			recorder.setEnabled(true);
			vi.advanceTimersByTime(3600000);
			const db = new DatabaseSync(name);
			try {
				db.exec("DROP TABLE timings");
			} finally {
				db.close();
			}
			if (when === "write") recorder.record(recorder.epoch, { at: Date.now(), sample: [0] });
			if (when === "prune") vi.advanceTimersByTime(3600000);
			expect(() => recorder.snapshot()).toThrow(/unavailable/i);
			expect(recorder.epoch).toBe(0);
		} finally {
			recorder.close();
		}
		vi.useRealTimers();
	}
	expect(warnings).toHaveBeenCalled();
});

it("reports a close failure once while keeping the recorder closed", () => {
	const recorder = new SqliteRecorder(file(), parse);
	recorder.setEnabled(true);
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const close = DatabaseSync.prototype.close;
	vi.spyOn(DatabaseSync.prototype, "close").mockImplementationOnce(function (this: DatabaseSync) {
		close.call(this);
		throw new Error("shutdown failed");
	});
	recorder.close();
	recorder.close();
	expect(warning).toHaveBeenCalledTimes(1);
	expect(() => recorder.snapshot()).toThrow(/unavailable/i);
});

it("isolates rejected epoch listeners and does not publish to observers attached mid-change", async () => {
	const warning = vi.spyOn(process, "emitWarning").mockImplementation(() => {});
	const recorder = new SqliteRecorder(file(), parse);
	const late = vi.fn();
	const rejected = Promise.reject(new Error("detached"));
	void rejected.catch(() => {});
	try {
		recorder.subscribe(() => {
			recorder.subscribe(late);
			return rejected;
		});
		recorder.setEnabled(true);
		await Promise.resolve();
		expect(warning).toHaveBeenCalledWith(expect.stringContaining("listener"));
		expect(late).not.toHaveBeenCalled();
		recorder.clear();
		expect(late).toHaveBeenCalledWith(recorder.epoch);
	} finally {
		recorder.close();
		await Promise.resolve();
	}
});

it("keeps the newest eligible samples when old reports arrive late or expire out of order", () => {
	vi.useFakeTimers();
	const path = file();
	const open = () => new SqliteRecorder(path, parse, { maxEntries: 3, maxAgeMs: 1000 });
	const recorder = open();
	try {
		recorder.setEnabled(true);
		const now = Date.now();
		const send = (id: number, at = now) => recorder.record(recorder.epoch, { at, sample: [id] });
		send(1);
		send(2, now - 900);
		send(3);
		expect(recorder.snapshot().count).toBe(3);
		vi.advanceTimersByTime(100);
		send(4);
		expect(recorder.snapshot().entries.map((row) => row.sample)).toEqual([[4], [3], [1]]);
		for (const id of [5, 6, 7]) send(id, now - 1000);
		send(8);
	} finally {
		recorder.close();
	}
	const reopened = open();
	try {
		expect(reopened.snapshot().entries.map((row) => row.sample)).toEqual([[8], [4], [3]]);
	} finally {
		reopened.close();
	}
});

it("ignores obsolete recording subscriptions and late observers after close", () => {
	const recorder = new SqliteRecorder(file(), parse);
	const listener = vi.fn();
	const first = recorder.subscribe(listener);
	expect(first()).toBe(true);
	const current = recorder.subscribe(listener);
	expect(first()).toBe(false);
	recorder.close();
	expect(listener).toHaveBeenCalledExactlyOnceWith(0);
	expect(current()).toBe(false);
	expect(recorder.subscribe(listener)()).toBe(false);
});
