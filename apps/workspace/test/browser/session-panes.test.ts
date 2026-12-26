import type { TranscriptToolCall } from "@tome/shared";
import { expect, it } from "vitest";
import { savedPanes, visiblePanes } from "../../web/src/extensions/session-panes.js";

it("keeps live and saved results in one pane and resets turn-scoped views after user input", () => {
	const call = (id: string, name = "report"): TranscriptToolCall => ({ id, name, arguments: {}, status: "done" });
	const view = {
		id: "history",
		name: "Report",
		title: "Report",
		command: "report",
		tools: ["report"],
		pane: () => null,
	};
	const current = {
		...view,
		id: "current",
		currentTurn: true,
		includeInPane: (row: TranscriptToolCall) => row.status === "done",
	};
	const first = { id: "entry-1", role: "assistant" as const, content: "", createdAt: "", toolCalls: [call("a")] };
	const user = { id: "entry-2", role: "user" as const, content: "Again", createdAt: "" };
	const history = savedPanes(
		[view, current],
		[first, user, { ...first, id: "entry-3", toolCalls: [call("b"), call("ignore", "other")] }],
	);
	const live = [call("b"), { ...call("c"), status: "running" as const }, call("d"), call("d")];
	const ids = (rows: ReturnType<typeof visiblePanes>) => rows.map((row) => row.calls.map((call) => call.id));
	expect(ids(visiblePanes(history, live, 3))).toEqual([
		["a", "b", "c", "d"],
		["b", "d"],
	]);
	expect(ids(visiblePanes(history))).toEqual([["a", "b"], ["b"]]);
	const empty = savedPanes([view, current], [first, user]);
	expect(visiblePanes(empty).map((v) => v.view.id)).toEqual(["history"]);
	expect(ids(visiblePanes(empty, [call("z")]))).toEqual([["a", "z"], ["z"]]);
	const next = { ...call("b"), status: "running" as const };
	expect(visiblePanes(history, [next])[0]?.calls).toEqual([call("a"), call("b"), next]);
	expect(ids(visiblePanes(history, [call("b")], 4))).toEqual([
		["a", "b", "b"],
		["b", "b"],
	]);
	expect(visiblePanes(empty, [{ ...next, id: "a" }])[0]?.calls.map((row) => row.status)).toEqual(["done", "running"]);
});
