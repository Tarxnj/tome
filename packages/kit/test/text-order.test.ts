import { expect, it } from "vitest";
import { byText } from "../src/text-order.ts";

it("keeps equal keys stable and orders paths like plain identifiers without locale folding", () => {
	const names = ["a", "z", "ä", "A", "a", "a\u0308", "🌎", "\uE000"];
	const rows = names.map((path, index) => ({ path, index })).sort(byText("path"));
	expect(rows.map((row) => row.path)).toEqual(names.sort());
	expect(rows.filter((row) => row.path === "a").map((row) => row.index)).toEqual([0, 4]);
});
