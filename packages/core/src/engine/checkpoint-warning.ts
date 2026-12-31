import { isRecord, jsonEqual } from "@tome/kit/json";
import type { EngineJournalEntry } from "./persisted-records.ts";

/** The inclusive, zero-based range of matching phase results. */
export type CheckpointWarning = { readonly firstStep: number; readonly lastStep: number };
export const checkpointWarningWindow = 4;

/** Inspect a single run's saved steps without running handlers or exposing their values. */
export function checkpointWarning(history: readonly EngineJournalEntry[]): CheckpointWarning | undefined {
	// SQL histories order equal timestamps by key, so phase 10 can precede phase 9.
	const recent: { index: number; entry: EngineJournalEntry }[] = [];
	let lastStep = -1;
	let seen = 0;
	let createdAt: number | undefined;
	for (let i = history.length - 1; i >= 0; i--) {
		const entry = history[i];
		if (!entry || (seen >= checkpointWarningWindow && entry.createdAt !== createdAt)) break;
		if (entry.stepKey === "version:checkpoint-task.initial" || entry.stepKey === "step:initial") continue;
		const match = entry.kind === "step" && /^step:phase:(0|[1-9]\d*):/.exec(entry.stepKey);
		if (!match) return;
		createdAt = entry.createdAt;
		seen++;
		const index = Number(match[1]);
		if (!Number.isSafeInteger(index)) return;
		const slot = index % checkpointWarningWindow;
		if ((recent[slot]?.index ?? -1) < index) recent[slot] = { index, entry };
		lastStep = Math.max(lastStep, index);
	}
	const last = recent[lastStep % checkpointWarningWindow]?.entry;
	if (!last?.activity || !/\.__phase(?:@[1-9]\d*)?$/.test(last.activity) || !isRecord(last.value)) return;
	const checkpoint = last.value.checkpoint;
	if (!isRecord(checkpoint) || typeof checkpoint.phase !== "string") return;
	const firstStep = lastStep - checkpointWarningWindow + 1;
	for (let offset = 0; offset < checkpointWarningWindow; offset++) {
		const index = lastStep - offset;
		const row = recent[index % checkpointWarningWindow];
		if (row?.index !== index) return;
		const { entry } = row;
		if (
			entry.runId !== last.runId ||
			entry.activity !== last.activity ||
			entry.stepKey !== `step:phase:${index}:${checkpoint.phase}` ||
			entry.status !== "ok" ||
			!isRecord(entry.value) ||
			entry.value.status !== "running" ||
			entry.value.progress !== undefined ||
			!jsonEqual(entry.value.checkpoint, checkpoint)
		)
			return;
	}
	return { firstStep, lastStep };
}
