import { it, expect } from "vitest";
import { approvalDetails, approvalPhrase, readToolName, summarizeToolSteps, toolDetailSummary } from "../tool-names.js";

it("keeps tool outcomes truthful for waiting, mixed and declined work", () => {
	const saved = { name: "write", status: "done" };
	expect(summarizeToolSteps([saved])).toBe("Saved file");
	expect(summarizeToolSteps([{ name: "write", status: "denied" }])).toMatch(/declined/i);
	expect(summarizeToolSteps([saved, { name: "edit", status: "error" }])).toMatch(/1 failed/);
	expect(summarizeToolSteps([{ name: "read", status: "waiting_approval" }])).toBe("Waiting for approval");
	expect(summarizeToolSteps([{ name: "edit", status: "preparing" }])).toBe("Preparing tools");
	expect(summarizeToolSteps([saved, { name: "web_fetch", status: "running" }])).toBe("Reading web page");
	expect(
		summarizeToolSteps(
			["read", "find", "write", "web_fetch", "bash", "computer_click"].map((name) => ({ name, status: "done" })),
		),
	).toBe("Read 2 files, searched 1 source, updated 1 file, ran 1 command and took 1 browser step");
	expect(summarizeToolSteps([saved, { name: "other", status: "done" }])).toBe("Worked through 2 steps");
});
it("names external, saved and unfamiliar tools even when the name is inherited", () => {
	expect(readToolName("mcp__team_docs__find__page")).toMatchObject({ label: "Find page", detail: "Team docs" });
	expect(readToolName("custom_count_words").label).toBe("Count words");
	expect(readToolName("constructor").label).toBe("Constructor");
	expect(approvalPhrase("mcp__team_docs__read", "*", {})).toBe("read on Team docs");
	expect(approvalPhrase("custom_find", "workspace", {})).toBe("find on workspace");
	expect(approvalPhrase("read", "*", {})).toBe("read a file");
	expect(approvalPhrase("codemode", "*", { text: "long source" })).toBe("run Code Mode");
});
it("shows the relevant file, domain or operation with bounded values and no internal fields", () => {
	for (const name of [
		"file_path",
		"path",
		"peer",
		"role",
		"agent",
		"agentId",
		"subagentId",
		"pattern",
		"query",
		"text",
	]) {
		expect(toolDetailSummary("fixture", { [name]: "  billing " })).toBe("billing");
	}
	expect(toolDetailSummary("web_fetch", { url: "https://www.example.org/a?query=private" })).toBe("example.org");
	expect(toolDetailSummary("web_fetch", { url: "not a link" })).toBe("not a link");
	expect(toolDetailSummary("save_skill", { slug: "check" })).toBe("/check");
	expect(toolDetailSummary("save_tool", { name: "check" })).toBe("check");
	expect(toolDetailSummary("bash", { command: `${"x".repeat(500)}\nsecond` })).toHaveLength(80);
	expect(approvalDetails({ __id: "private", empty: null, name: "Pilot", params: [1, 2] })).toEqual([
		{ label: "Name", value: "Pilot" },
		{ label: "Params", value: "[1,2]" },
	]);
});
