import { checkpointWarning, type EngineJournalEntry } from "@tome/core/engine";
import { expect, it } from "vitest";

function phase(index: number): EngineJournalEntry {
	return {
		runId: "private-run",
		stepKey: `step:phase:${index}:private:phase`,
		kind: "step",
		activity: "private-work.__phase@2",
		status: "ok",
		value: { status: "running", checkpoint: { phase: "private:phase", items: [{ count: 1 }] } },
		createdAt: index,
	};
}

it("reports only the range of repeated saved checkpoints without revealing task data", () => {
	const rows = [phase(7), phase(8), phase(9)];
	expect(checkpointWarning(rows)).toBeUndefined();
	rows.push({
		...phase(10),
		value: { status: "running", checkpoint: { items: [{ count: 1 }], phase: "private:phase" } },
	});
	expect(checkpointWarning(rows)).toStrictEqual({ firstStep: 7, lastStep: 10 });
	expect(checkpointWarning([...rows, phase(11)])).toStrictEqual({ firstStep: 8, lastStep: 11 });
});

it("reads unversioned histories with same-millisecond timestamps in numerical phase order", () => {
	const rows = Array.from({ length: 14 }, (_, index) => ({ ...phase(index), createdAt: 0, activity: "old.__phase" }));
	rows.sort((a, b) => a.stepKey.localeCompare(b.stepKey));
	expect(checkpointWarning(rows)).toStrictEqual({ firstStep: 10, lastStep: 13 });
	expect(
		checkpointWarning([
			...rows,
			{ ...phase(14), createdAt: 0, activity: "old.__phase", value: { status: "completed", result: null } },
		]),
	).toBeUndefined();
});

it("breaks the streak for waits, declared work, changing data, errors, and unrelated steps", () => {
	const checkpoint = { phase: "private:phase", items: [{ count: 1 }] };
	for (const change of [
		{ value: { status: "sleeping", checkpoint, until: 8_640_000_000_000_000 } },
		{ value: { status: "sleeping", checkpoint, signals: [{ signal: "ready", key: "editor" }] } },
		{ value: { status: "waiting", checkpoint, runIds: ["child"] } },
		{ value: { status: "running", checkpoint, progress: "external" } },
		{ value: { status: "running", checkpoint, progress: "intentional-repeat" } },
		{ value: { status: "running", checkpoint: { ...checkpoint, items: [{ count: 2 }] } } },
		{ value: { status: "running", checkpoint: { ...checkpoint, phase: "next" } } },
		{ value: { status: "failed", error: "problem" } },
		{ value: null },
		{ status: "err" },
		{ activity: "other" },
		{ runId: "another" },
		{ stepKey: "step:phase:2:elsewhere" },
		{ stepKey: "step:phase:99:private:phase" },
		{ stepKey: "step:phase:9007199254740992:private:phase" },
		{ stepKey: "step:phase:1:private:phase" },
	] satisfies Partial<EngineJournalEntry>[]) {
		expect(checkpointWarning([phase(0), phase(1), { ...phase(2), ...change }, phase(3)])).toBeUndefined();
	}
	const rows = [phase(0), phase(1), phase(2), phase(3)];
	expect(
		checkpointWarning([...rows, { ...phase(4), kind: "activity_child", stepKey: "child:activity" }]),
	).toBeUndefined();
	expect(checkpointWarning(rows.map((row) => ({ ...row, activity: "unrelated" })))).toBeUndefined();
});

it("suppresses an ambiguous tie with other work but accepts a fresh run of repeated phases", () => {
	const child: EngineJournalEntry = { ...phase(0), kind: "activity_child", stepKey: "child:activity" };
	const rows = [phase(1), phase(2), phase(3), phase(4)];
	expect(checkpointWarning([{ ...child, createdAt: 1 }, ...rows])).toBeUndefined();
	expect(checkpointWarning([child, ...rows])).toStrictEqual({ firstStep: 1, lastStep: 4 });
});
