import { expectPresent } from "../../../../../test/expect-present.ts";
import { expect, it } from "vitest";
import { dockPanel, mapPanels, panels, restoreSplit, type PanelGroup } from "../web/panel-layout.js";

const layout = {
	across: true,
	percent: 60,
	first: "files",
	second: { across: false, percent: 45, first: "preview", second: "view:results" },
} satisfies PanelGroup;
it("collapses only the missing branch of a nested workspace", () => {
	expect(mapPanels(layout, (t) => (t === "preview" ? null : t))).toEqual({ ...layout, second: "view:results" });
	expect(mapPanels(layout, (t) => (t === "files" ? null : t))).toEqual(layout.second);
	expect(mapPanels(layout, () => null)).toBeNull();
	expect(mapPanels(null, (t) => t)).toBeNull();
});
it("swaps a nested tab without changing the other open views", () => {
	const next = mapPanels(layout, (t) => (t === "preview" ? "files" : t === "files" ? "preview" : t));
	expect(panels(expectPresent(next))).toEqual(["preview", "files", "view:results"]);
	expect(panels(layout)).toEqual(["files", "preview", "view:results"]);
});

it("restores saved ratios but collapses disabled and duplicate views", () => {
	const saved = JSON.stringify({ across: true, split: layout });
	expect(restoreSplit(saved, ["files", "preview", "view:results"])).toEqual({ across: true, split: layout });
	expect(restoreSplit(saved, ["files", "preview"])).toEqual({ across: true, split: { ...layout, second: "preview" } });
	expect(restoreSplit(saved, ["terminal"])).toBeNull();
	expect(restoreSplit("not JSON", ["files"])).toBeNull();
	expect(
		restoreSplit(JSON.stringify({ across: true, split: { ...layout, percent: 90 } }), ["files", "preview"]),
	).toBeNull();
	expect(restoreSplit(JSON.stringify({ across: false, split: { ...layout, second: "files" } }), ["files"])).toEqual({
		across: false,
		split: "files",
	});
});

it("docks a panel or intact group and rejects drops inside the moving branch", () => {
	const tree: PanelGroup = { across: false, percent: 35, first: layout, second: "terminal" };
	expect(dockPanel(tree, layout.second, "terminal", "left")).toEqual({
		...tree,
		first: "files",
		second: { across: true, percent: 50, first: layout.second, second: "terminal" },
	});
	expect(dockPanel(tree, layout.second, "preview", "below")).toBe(tree);
	expect(dockPanel(tree, "activity", "preview", "above")).toBe(tree);
	expect(dockPanel(tree, "files", "preview", "right")).toEqual({
		...tree,
		first: {
			across: false,
			percent: 45,
			first: { across: true, percent: 50, first: "preview", second: "files" },
			second: "view:results",
		},
	});
	expect(dockPanel(layout, "files", "preview", "above")).toEqual({
		across: false,
		percent: 45,
		first: { across: false, percent: 50, first: "files", second: "preview" },
		second: "view:results",
	});
});
