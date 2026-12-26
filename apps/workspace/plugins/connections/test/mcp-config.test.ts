import { suggestedApp, googleAppScope, GMAIL_READ_SCOPE } from "@tome/shared";
import { expect, it } from "vitest";
import { parseArguments, formatArguments, parseEnvironment } from "../web/mcp-config.ts";
it("round trips imported arguments through the editable command line", () => {
	const args = ["", "work folder", "jobs", "one=two", 'quote"ok', "it's", "\\", String.raw`C:\Users\Ada\Project`];
	expect(parseArguments(formatArguments(args))).toEqual(args);
});
it("preserves explicit empty values and rejects ambiguous environment overrides", () => {
	expect(parseEnvironment("KEY=one=two\nMODE=read\nEMPTY=\n\n")).toEqual({ KEY: "one=two", MODE: "read", EMPTY: "" });
	for (const line of ["NO_VALUE", "=value", "WITH SPACE=one", "KEY=one\nKEY=two", "__proto__=value"])
		expect(() => parseEnvironment(line)).toThrow(/variable/i);
});

it("shows a canonical server address and rejects credentials or commands in chat suggestions", () => {
	expect(suggestedApp(" Google Calendar ")).toMatchObject({ name: "Google Calendar", local: false });
	expect(suggestedApp("https://TRACKER.example:443/r/../issues")).toEqual({
		name: "tracker.example",
		url: "https://tracker.example/issues",
		local: false,
	});
	expect(suggestedApp("http://[::1]:3456/mcp")?.local).toBe(true);
	for (const value of [
		undefined,
		"node ./server",
		"https://",
		"https://app.example/a\nb",
		"https://app.example?key=test",
		"https://id:pass@app.example",
		"https://app.example#token",
		"http://app.example/mcp",
		"file:///local",
	])
		expect(suggestedApp(value)).toBeUndefined();
});

it("matches the same Google service after URL normalization without admitting other destinations", () => {
	const endpoint = "https://GmailMCP.googleapis.com:443/mcp/v1";
	expect(googleAppScope(endpoint)).toBe(GMAIL_READ_SCOPE);
	for (const candidate of [
		null,
		"invalid",
		`${endpoint}2`,
		`${endpoint}?other`,
		`${endpoint}#other`,
		"https://owner@gmailmcp.googleapis.com/mcp/v1",
		"http://gmailmcp.googleapis.com/mcp/v1",
		"https://gmailmcp.googleapis.com.other.test/mcp/v1",
	])
		expect(googleAppScope(candidate)).toBeUndefined();
});
