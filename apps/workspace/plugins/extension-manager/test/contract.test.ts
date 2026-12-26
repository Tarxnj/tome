import { expect, it } from "vitest";
import { parseUiExtensionFile, readExtensionViews } from "../contract.js";
import { builtinName } from "../../tools/contract.js";

it("separates an imported panel's manifest from its HTML and validates the result", () => {
	const header = '<!-- tome {"id":"usage","name":"Usage","views":["widget","panel"],"html":"discarded"} -->';
	const body = "<main>First line\nSecond line</main>";
	expect(parseUiExtensionFile(header + body)).toEqual({
		id: "usage",
		name: "Usage",
		views: ["widget", "panel"],
		html: body,
	});
	for (const text of [body, `<!-- tome {bad header} -->${body}`, header, header.replace("widget", "panel") + body])
		expect(() => parseUiExtensionFile(text)).toThrow();
});

it("requires a single valid revision and independent unique IDs before accepting a view list", () => {
	const ui = { id: "cost", name: "Cost", views: ["panel"], html: "<p>Total</p>" };
	const tools = { id: "cost", name: "Cost", tool: "estimate", card: "<p>Estimate</p>" };
	const valid = { revision: "1".repeat(64), bundles: [{ name: "estimate", version: "1" }], ui: [ui], tools: [tools] };
	expect(readExtensionViews(valid)).toEqual(valid);
	for (const change of [
		{ revision: "latest" },
		{ ui: [ui, ui] },
		{ tools: [tools, tools] },
		{ tools: [{ ...tools, id: "changes" }] },
		{ ui: [{ ...ui, id: "Unknown" }] },
	])
		expect(() => readExtensionViews({ ...valid, ...change })).toThrow();
	expect(builtinName("files")).toBe("files");
	expect(() => builtinName("toString")).toThrow(/Unknown built-in.*files/);
});
