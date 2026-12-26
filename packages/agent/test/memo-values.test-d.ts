import type { ToolExecutionApi } from "../src/index.ts";

interface Snapshot {
	readonly count: number;
	readonly tags: readonly string[];
	readonly nested?: { readonly done: boolean };
	readonly value?: string;
	readonly flag?: boolean;
}

export function checkMemoValues(api: ToolExecutionApi, snapshot: Snapshot) {
	if (!api.updateStateWithMemo) return;
	const memo: Promise<Snapshot> = api.putMemo("typed", snapshot);
	const atomic: Promise<{ readonly value: Snapshot | undefined; readonly memo: Snapshot; readonly created: boolean }> =
		api.updateStateWithMemo<Snapshot, Snapshot>("app.state", () => snapshot, { key: "done", value: snapshot });
	void memo;
	void atomic;
	// @ts-expect-error Date instances are not JSON memo values.
	api.putMemo("date", new Date());
	// @ts-expect-error Functions are not JSON memo values.
	api.putMemo("function", () => 1);
	// @ts-expect-error Bigints are not JSON memo values.
	api.putMemo("bigint", 1n);
	// @ts-expect-error Non-JSON values nested in objects are rejected too.
	api.putMemo("nested-date", { value: new Date() });
	// @ts-expect-error Atomic terminal memos obey the same JSON value boundary.
	api.updateStateWithMemo("app.state", () => ({}), { key: "date", value: new Date() });
	// @ts-expect-error Atomic terminal memos reject functions.
	api.updateStateWithMemo("app.state", () => ({}), { key: "function", value: () => 1 });
	// @ts-expect-error Atomic terminal memos reject bigints.
	api.updateStateWithMemo("app.state", () => ({}), { key: "bigint", value: 1n });
	// @ts-expect-error Atomic state updates cannot return a non-JSON value.
	api.updateStateWithMemo<Date, string>("app.state", () => new Date(), { key: "done", value: "ok" });
	// @ts-expect-error Inferred atomic state values have the same boundary.
	api.updateStateWithMemo("app.state", () => new Date(), { key: "done", value: "ok" });
}
