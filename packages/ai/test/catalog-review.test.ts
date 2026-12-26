import { expect, it } from "vitest";
import { compareModels } from "../catalog/review.ts";

const entry = { provider: "example", id: "text", type: "chat", cost: { input: 1, output: 3 } };
it("separates catalog changes by provider and kind, independent of field order", () => {
	const image = { ...entry, type: "image" };
	const dropped = { ...entry, id: "gone" };
	const other = { ...entry, provider: "another" };
	const changed = { ...entry, cost: { output: 3, input: 2 }, contextWindow: 50000 };
	expect(compareModels([entry, dropped, image], [other, image, changed])).toEqual([
		{ provider: "another", type: "chat", id: "text", change: "added" },
		{ provider: "example", type: "chat", id: "gone", change: "removed" },
		{ provider: "example", type: "chat", id: "text", change: "modified", fields: ["contextWindow", "cost"] },
	]);
	expect(compareModels([entry], [{ ...entry, cost: { output: 3, input: 1 } }])).toEqual([]);
});
it("rejects duplicate model identities and empty candidates", () => {
	expect(() => compareModels([entry], [entry, entry])).toThrow(/duplicate/i);
	expect(() => compareModels([entry], [])).toThrow(/empty/i);
});
