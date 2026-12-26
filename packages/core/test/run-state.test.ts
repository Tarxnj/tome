import { expect, it } from "vitest";
import { decodeRunSummary, runStateOf, type RunSummaryRow } from "@tome/core/engine";

const base: RunSummaryRow = {
	run_id: "build",
	workflow: "publish",
	status: "running",
	supervision: "drain",
	parent_run_id: "batch",
	parent_close_policy: "cancel",
	completion_json: null,
	output_json: null,
	error_json: null,
	cancel_reason: null,
};

it.each(["running", "queued", "suspended", "completing"])("keeps %s work unsettled", (status) => {
	const row = decodeRunSummary({ ...base, status });
	expect(row).toEqual({
		runId: "build",
		workflow: "publish",
		status,
		supervision: "drain",
		parentRunId: "batch",
		parentClosePolicy: "cancel",
	});
});

it("keeps a proposed result separate until children finish", () => {
	const result = { status: "completed", value: { id: 1 } };
	const pending = decodeRunSummary({ ...base, status: "completing", completion_json: JSON.stringify(result) });
	expect(pending.candidateOutcome).toEqual(result);
	expect(pending).not.toHaveProperty("outcome");
	const completed = decodeRunSummary({ ...base, status: "completed", output_json: JSON.stringify(result.value) });
	expect(completed.outcome).toEqual(result);
});

it("exposes the matching failure or cancellation", () => {
	const failure = decodeRunSummary({ ...base, status: "failed", error_json: JSON.stringify({ message: "offline" }) });
	expect(failure.outcome).toEqual({ status: "failed", error: { message: "offline" } });
	const cancelled = decodeRunSummary({ ...base, status: "cancelled", cancel_reason: "user" });
	expect(cancelled.outcome).toEqual({ status: "cancelled", reason: "user" });
});

it("rejects inconsistent run states before presenting them to observers", () => {
	expect(() => runStateOf("completed")).toThrow(/Missing outcome/);
	expect(() => decodeRunSummary({ ...base, status: "paused" })).toThrow(/invalid run status/);
	expect(() => decodeRunSummary({ ...base, parent_close_policy: "typo" })).toThrow(/parent close policy/);
});

it("refuses a result with both a success and an error even when the input is a variable", () => {
	const contradictory = { status: "completed", value: 1, error: { message: "offline" } } as const;
	expect(() => runStateOf(contradictory)).toThrow(/outcome/);
});

it.each([
	"null",
	"[]",
	'{"status":"running"}',
	'{"status":"completed"}',
	'{"status":"failed","error":{}}',
	'{"status":"cancelled","value":1}',
	'{"status":"cancelled","reason":1}',
])("rejects malformed candidate %s before exposing a run", (completionJson) => {
	expect(() => decodeRunSummary({ ...base, status: "completing", completion_json: completionJson })).toThrow(
		/outcome/,
	);
});

it.each(["null", "[]", '{"message":5}', '{"message":"lost","code":3}'])(
	"rejects malformed stored failure %s",
	(errorJson) => {
		expect(() => decodeRunSummary({ ...base, status: "failed", error_json: errorJson })).toThrow(/error/);
	},
);

it("keeps failed and cancelled candidates separate from the final outcome", () => {
	for (const outcome of [
		{ status: "failed", error: { message: "offline", code: "OFFLINE" } },
		{ status: "cancelled" },
		{ status: "cancelled", reason: "user" },
	]) {
		expect(
			decodeRunSummary({ ...base, status: "completing", completion_json: JSON.stringify(outcome) }).candidateOutcome,
		).toEqual(outcome);
	}
});
