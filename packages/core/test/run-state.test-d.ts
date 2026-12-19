import type { RunRecord } from "@tome/core/engine";

declare function inspect(record: RunRecord): void;

const identity = { runId: "a", workflow: "generate" };
const outcome = { status: "completed", value: 4 } as const;
inspect({ ...identity, status: "completed", outcome });
inspect({ ...identity, status: "running" });
inspect({ ...identity, status: "completing", candidateOutcome: outcome });
// @ts-expect-error A persisted completion must carry its result.
inspect({ ...identity, status: "completed" });
// @ts-expect-error A candidate is not a settled result.
inspect({ ...identity, status: "completing", outcome });
// @ts-expect-error A running task has no terminal outcome.
inspect({ ...identity, status: "running", outcome });
// @ts-expect-error The status and the outcome must agree.
inspect({ ...identity, status: "failed", outcome });

export function failureMessage(record: RunRecord) {
	if (record.status === "failed") return record.outcome.error.message;
	return undefined;
}
