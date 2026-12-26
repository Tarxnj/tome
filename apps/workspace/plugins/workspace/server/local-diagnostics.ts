import { join } from "node:path";
import { readSchema, StepTimingSchema, type StepTiming, type TraceSummary } from "@tome/shared";
import { SqliteRecorder } from "@tome/spine/diagnostics/node";
import { HttpError } from "@tome/spine/http";
import type { TomeDb } from "../../../src/storage/database.js";
import { timingKey, stepTelemetry } from "./step-timing.js";

export class LocalDiagnostics extends SqliteRecorder<StepTiming> {
	readonly telemetry = stepTelemetry(
		() => this.epoch,
		(epoch, entry) => this.record(epoch, entry),
	);
	constructor(dataDir: string) {
		super(join(dataDir, "diagnostics.sqlite"), (value) => readSchema(StepTimingSchema, value));
	}
	async traces(db: TomeDb, query: URLSearchParams) {
		const trace = query.get("trace");
		if (trace !== null && !/^[a-f0-9]{16}$/.test(trace)) throw new HttpError(400, "Invalid trace identifier.");
		const channel = query.get("channelId");
		let runs: Set<string> | undefined;
		if (channel !== null) {
			const chat = await db.getChannel(channel);
			if (!chat) throw new HttpError(404, "Conversation not found.");
			const rows = await db.sqlite.all<{ run_id: string }>(
				`SELECT run_id FROM tome_submissions WHERE conversation_id=? AND run_id IS NOT NULL
				ORDER BY id DESC LIMIT 1000`,
				chat.runtimeConversationId,
			);
			runs = new Set(rows.map(({ run_id }) => timingKey(run_id)));
		}
		const entries = this.history().filter((item) => !runs || runs.has(item.run));
		if (trace !== null) return entries.filter((item) => (item.trace ?? item.run) === trace);
		const byTrace = new Map<string, TraceSummary>();
		for (const entry of entries) {
			const key = entry.trace ?? entry.run;
			const group = byTrace.get(key) ?? {
				trace: key,
				at: entry.at,
				steps: 0,
				elapsedMs: 0,
				retries: 0,
				failures: 0,
			};
			group.at = Math.max(group.at, entry.at);
			group.steps++;
			group.elapsedMs += entry.elapsedMs;
			if (entry.attempt > 1) group.retries++;
			if (entry.outcome === "error") group.failures++;
			byTrace.set(key, group);
		}
		return [...byTrace.values()].sort((a, b) => b.at - a.at);
	}
	protected override unavailable() {
		return new HttpError(503, "Local diagnostics unavailable. Check the data folder and restart the host.");
	}
}
