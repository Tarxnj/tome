import { createLabels } from "@tome/kit/messages";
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
	).toBe("1 file read, 1 search, 1 file update, 1 page request, 1 command and 1 browser step");
	const grouped = (...names: string[]) => summarizeToolSteps(names.map((name) => ({ name, status: "done" })));
	expect(grouped("ls", "ls")).toBe("2 directory listings");
	expect(grouped("find", "grep", "ls")).toBe("2 searches and 1 directory listing");
	expect(grouped("write", "edit", "preview_app")).toBe("2 file updates and 1 preview");
	expect(grouped("read", "bash", "read", "web_fetch")).toBe("2 file reads, 1 command and 1 page request");
	expect(summarizeToolSteps([saved, { name: "other", status: "done" }])).toBe("Worked through 2 steps");
});
it("keeps grouped actions, mixed failures and step counts in the selected language", () => {
	const labels = createLabels("fr", {
		"{count} file update": "{count} modification de fichier",
		"{count} searches": "{count} recherches",
		"{first} and {last}": "{first} et {last}",
		"Worked through {count} steps": "Travail effectué en {count} étapes",
		"{count} failed": "échecs : {count}",
		"{count} declined": "refus : {count}",
		"{count} cancelled": "annulations : {count}",
	});
	const steps = ["grep", "edit", "find"].map((name) => ({ name, status: "done" }));
	expect(summarizeToolSteps(steps, labels)).toBe("2 recherches et 1 modification de fichier");
	expect(summarizeToolSteps([...steps, { name: "external", status: "done" }], labels)).toBe(
		"Travail effectué en 4 étapes",
	);
	expect(
		summarizeToolSteps(
			["denied", "error", "cancelled"].map((status) => ({ name: "bash", status })),
			labels,
		),
	).toBe("échecs : 1, refus : 1, annulations : 1");
});

it("names external, saved and unfamiliar tools even when the name is inherited", () => {
	expect(readToolName("mcp__team_docs__find__page")).toMatchObject({ label: "Find page", detail: "Team docs" });
	expect(readToolName("custom_count_words").label).toBe("Count words");
	expect(readToolName("constructor").label).toBe("Constructor");
	expect(approvalPhrase("mcp__team_docs__read", "*", {})).toBe("read on Team docs");
	expect(approvalPhrase("custom_find", "workspace", {})).toBe("find on workspace");
	expect(approvalPhrase("read", "*", { path: " src/test.ts " })).toBe("read a file: src/test.ts");
	expect(approvalPhrase("read", "*", {})).toBe("read a file");
	expect(approvalPhrase("codemode", "*", { text: "long source" })).toBe("run Code Mode");
});
it("distinguishes plugin changes without filling the row with a module id", () => {
	const plugin = "cafe1234".repeat(8);
	for (const action of ["update", "rollback", "disable"]) {
		expect(toolDetailSummary("manage_plugin", { action, plugin })).toBe(`${action} cafe1234`);
	}
	expect(toolDetailSummary("manage_plugin", { action: "create", plugin: "draft-count" })).toBe("create draft-count");
	expect(toolDetailSummary("manage_plugin", { plugin })).toBe("cafe1234");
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
