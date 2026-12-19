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
	const history = savedPanes(
		[view, current],
		[
			{ role: "assistant", toolCalls: [call("a")] },
			{ role: "user" },
			{ role: "assistant", toolCalls: [call("b"), call("ignore", "other")] },
		],
	);
	const live = [call("b"), { ...call("c"), status: "running" as const }, call("d"), call("d")];
	const ids = (rows: ReturnType<typeof visiblePanes>) => rows.map((row) => row.calls.map((call) => call.id));
	expect(ids(visiblePanes(history, live))).toEqual([
		["a", "b", "c", "d"],
		["b", "d"],
	]);
	expect(ids(visiblePanes(history))).toEqual([["a", "b"], ["b"]]);
	const empty = savedPanes([view, current], [{ role: "assistant", toolCalls: [call("a")] }, { role: "user" }]);
	expect(visiblePanes(empty).map((v) => v.view.id)).toEqual(["history"]);
	expect(ids(visiblePanes(empty, [call("z")]))).toEqual([["a", "z"], ["z"]]);
});
