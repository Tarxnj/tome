import { readSchema } from "@tome/kit/schema";
import { expect, it } from "vitest";
import { HostModuleStatusSchema, parseUiExtensionFile, readExtensionViews } from "../contract.js";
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

it("requires an active revision for a running worker and excludes one for retired workers", () => {
	const hash = "b".repeat(64);
	const report = { id: "a".repeat(64), selected: hash, active: hash, lastChange: 2, decision: { state: "settled" } };
	for (const worker of [
		{ id: 1, state: "running", active: null },
		{ id: 2, state: "inactive", active: hash },
		{ id: 3, state: "retired", active: hash },
		{ id: 4, state: "unreported", active: hash },
	])
		expect(() => readSchema(HostModuleStatusSchema, { ...report, workers: [worker] })).toThrow();
});

it("accepts one versioned workspace module per plugin and keeps file imports separate", () => {
	const view = { name: "notice", apiVersion: 1, source: "export default () => ({ AbovePrompt: () => null })" };
	const snapshot = { revision: "a".repeat(64), bundles: [], ui: [], tools: [], workspaces: [view] };
	expect(readExtensionViews(snapshot)).toEqual(snapshot);
	for (const workspaces of [
		[view, view],
		[{ ...view, source: " " }],
		[{ ...view, apiVersion: 2 }],
		[{ ...view, name: "not valid" }],
		[{ ...view, projectId: "" }],
		[{ ...view, source: "a".repeat(262145) }],
	])
		expect(() => readExtensionViews({ ...snapshot, workspaces })).toThrow();
	const header = { id: "note", name: "Note", views: ["widget"], workspace: view };
	expect(() => parseUiExtensionFile(`<!-- tome ${JSON.stringify(header)} -->Hello`)).toThrow();
});
