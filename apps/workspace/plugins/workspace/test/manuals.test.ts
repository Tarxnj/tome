import * as fs from "node:fs/promises";
import { expect, it, vi } from "vitest";
vi.mock("node:fs/promises", async (original) => ({ ...(await original<typeof fs>()) }));
import { useChatHost } from "../../../test/support/chat-host.js";
import { toolTurn } from "../../../test/support/tool-turn.js";
import { expectPresent } from "../../../../../test/expect-present.ts";
import { defineTool } from "@tome/agent";
import { Type } from "typebox";

const { start, currentCapabilities } = useChatHost();
const agentId = "agent-tome";

it("can retry a missing guide bundle without exposing filesystem errors", async () => {
	const host = await start();
	const chat = await host.live.runtime.createChannel({ agentId });
	const ask = () => toolTurn(host, chat.id, "lookup_docs", { action: "list" });
	const actual = fs.readFile;
	const unavailable = vi.spyOn(fs, "readFile").mockImplementation((path, opts) => {
		if (String(path).endsWith("manuals.json")) return Promise.reject(new Error("Host path /home/private"));
		return actual(path, opts);
	});
	try {
		const result = await ask();
		expect(result.isError).toBe(true);
		expect(result.text).toMatch(/rebuild/i);
		expect(result.text).not.toContain("/home/private");
	} finally {
		unavailable.mockRestore();
	}
	expect((await ask()).isError).toBe(false);
});

it("looks up a section from the shipped guides without adding the manuals to every prompt", async () => {
	const host = await start();
	const chat = await host.live.runtime.createChannel({ agentId });
	const capabilities = await currentCapabilities(host, chat.id);
	expect(capabilities.tools).toContain("lookup_docs");
	expect(capabilities.prompt).toContain("lookup_docs");
	expect(capabilities.prompt).not.toContain("Access over cellular data");
	const lookup = async (args: Parameters<typeof toolTurn>[3]) => {
		const call = await toolTurn(host, chat.id, "lookup_docs", args);
		expect(call.isError, call.text).toBe(false);
		return JSON.parse(call.text);
	};
	const matches = await lookup({ action: "search", query: "cellular data" });
	expect(matches.items[0]).toMatchObject({ guide: "app/phone", heading: "Access over cellular data" });
	const { guide, section } = matches.items[0];
	const outline = await lookup({ action: "outline", guide });
	expect(outline.items).toContainEqual(expect.objectContaining({ section, heading: matches.items[0].heading }));
	const result = await lookup({ action: "read", guide, section });
	expect(result.text).toContain("## Access over cellular data");
	expect(result.text).not.toContain("## Remove a device");
	expect((await lookup({ action: "read", guide: "app/app-extensions" })).text).toContain(
		"Choose and build extensions",
	);
	expect((await lookup({ action: "read", guide: "package/agent" })).text).toContain("@tome/agent");
	expect((await toolTurn(host, chat.id, "lookup_docs", { action: "read", guide: "../../package.json" })).isError).toBe(
		true,
	);
});

it("answers product questions with the guides that ship in the current build", async () => {
	const host = await start();
	const chat = await host.live.runtime.createChannel({ agentId });
	for (const [guide, query, needed] of [
		["app/sharing", "edit a document together", "New document"],
		["app/providers-and-auth", "generate images", "Specialist models"],
		["app/model-context", "lookup_docs", "scope"],
		["app/app-extensions", "manage_plugin", "inspect_tome"],
		["app/credential-storage", "tome keychain recover", "original"],
		["app/discord", "Invite to server", "Reply model"],
	] as const) {
		const ask = (args: Parameters<typeof toolTurn>[3]) => toolTurn(host, chat.id, "lookup_docs", { ...args, guide });
		const results = await ask({ action: "search", query });
		const { section } = JSON.parse(results.text).items[0];
		expect((await ask({ action: "read", section })).text).toContain(needed);
	}
});

it("can look up the shipped report example and preview it locally without saving anything", async () => {
	const host = await start();
	const chat = await host.live.runtime.createChannel({ agentId });
	const result = await toolTurn(host, chat.id, "lookup_docs", { action: "read", guide: "app/reports" });
	expect(result.isError, result.text).toBe(false);
	const { text } = JSON.parse(result.text);
	const code = expectPresent(/\x60{3}tome-report\n([\s\S]+?)\n\x60{3}/.exec(text)?.[1]);
	const post = (data: unknown) => ({ method: "POST", body: JSON.stringify(data) });
	const spec = post({ profileId: agentId, name: "Waiting", days: 30, automatic: false, contains: "", code });
	expect((await host.call("/api/reports/preview", spec)).status).toBe(404);
	expect((await host.call("/api/optional-apps", post({ name: "saved-reports", enabled: true }))).ok).toBe(true);
	const response = await host.call("/api/reports/preview", spec);
	expect(await response.json()).toMatchObject({
		chats: 1,
		table: { columns: ["Project", "Chat", "Last active"], rows: [] },
	});
	expect(await (await host.call("/api/reports?profile=agent-tome")).json()).toEqual([]);
});

it("only advertises enabled plugin guides and follows changes to the current extension", async () => {
	const tool = defineTool({
		name: "join_clips",
		description: "Join clips.",
		parameters: Type.Object({}),
		async execute() {
			return { output: [] };
		},
	});
	const plugin = { name: "cut", tools: [tool], documentation: "# Combining clips\n\nEdit the cut." };
	const host = await start({ extensions: [plugin] });
	const { db, runtime } = host.live;
	const chat = await runtime.createChannel({ agentId });
	const read = () => toolTurn(host, chat.id, "lookup_docs", { action: "read", guide: "plugin/cut" });
	expect((await read()).isError).toBe(true);
	const agent = expectPresent(await db.getAgent(agentId));
	await db.updateAgent(agentId, { enabledTools: [...agent.enabledTools, tool.name] });
	expect((await read()).text).toContain("Combining clips");
	runtime.reloadExtensions([{ ...plugin, documentation: "# New timeline" }]);
	expect((await read()).text).toContain("New timeline");
	runtime.reloadExtensions([]);
	expect((await read()).isError).toBe(true);
	await db.updateAgent(agentId, { enabledTools: [] });
	const hidden = await currentCapabilities(host, chat.id);
	expect(hidden.prompt).not.toContain("lookup_docs");
	expect(hidden.tools).not.toContain("lookup_docs");
});

it("pages without splitting a character, ignores code headings and rejects unknown sections", async () => {
	const documentation = `${"a".repeat(5999)}🌙\n~~~sh\n# Hidden\n~~~\n## Visible\nNext step.`;
	const host = await start({ extensions: [{ name: "night", documentation }] });
	const chat = await host.live.runtime.createChannel({ agentId });
	const guide = "plugin/night";
	const ask = (args: Parameters<typeof toolTurn>[3]) => toolTurn(host, chat.id, "lookup_docs", args);
	const first = JSON.parse((await ask({ action: "list" })).text);
	expect(first.items[0]).toMatchObject({ guide });
	expect(first.nextStart).toBe(first.items.length);
	const second = JSON.parse((await ask({ action: "list", start: first.nextStart })).text);
	expect(second.items[0].guide).not.toBe(guide);
	const outline = JSON.parse((await ask({ action: "outline", guide })).text);
	expect(outline.items.map(({ heading }: { heading: string }) => heading)).toEqual([guide, "Visible"]);
	const a = JSON.parse((await ask({ action: "read", guide })).text);
	const b = JSON.parse((await ask({ action: "read", guide, start: a.nextStart })).text);
	expect(b.text).toMatch(/^🌙/);
	expect(a.text + b.text).toBe(documentation);
	const found = await ask({ action: "search", guide, query: "nIgHt step" });
	expect(JSON.parse(found.text).items).toEqual([expect.objectContaining({ guide, section: 2 })]);
	for (const args of [
		{ action: "search" },
		{ action: "outline" },
		{ action: "read", guide, section: 3 },
		{ action: "read", guide, start: 10000 },
	])
		expect((await ask(args)).isError).toBe(true);
	expect(() => host.live.runtime.reloadExtensions([{ name: "night", documentation: "x".repeat(65537) }])).toThrow(
		/Plugin guides/,
	);
});

it("keeps guide lookup off when disabled by the host", async () => {
	const host = await start({ disabledExtensions: ["manuals"] });
	const chat = await host.live.runtime.createChannel({ agentId });
	expect((await currentCapabilities(host, chat.id)).prompt).not.toContain("lookup_docs");
});

it("opens a generated API symbol on demand without loading the reference into a normal chat", async () => {
	const host = await start();
	const chat = await host.live.runtime.createChannel({ agentId });
	const read = vi.spyOn(fs, "readFile");
	const ask = async (args: Parameters<typeof toolTurn>[3]) => {
		const response = await toolTurn(host, chat.id, "lookup_docs", args);
		expect(response.isError, response.text).toBe(false);
		return JSON.parse(response.text);
	};
	const references = () => read.mock.calls.filter(([file]) => String(file).endsWith("manuals-api.json"));
	try {
		expect((await ask({ action: "read", guide: "app/overview" })).text).toContain("tome desktop app");
		expect(references()).toHaveLength(0);
		const guide = "api/declarations/agent/extensions/agent-definitions";
		const found = await ask({ action: "search", scope: "api", query: "defineExtension" });
		const entry = found.items.find(
			(item: { guide: string; heading: string }) => item.guide === guide && item.heading.includes("defineExtension"),
		);
		expect(entry).toBeDefined();
		expect((await ask({ action: "read", guide, section: entry.section })).text).toMatch(/function defineExtension/);
		expect(
			(await ask({ action: "list", scope: "api" })).items.some((m: { guide: string }) => m.guide === "api/agent"),
		).toBe(true);
		expect(references()).toHaveLength(1);
	} finally {
		read.mockRestore();
	}
});

it("finds indented headings and quotes the search term when another word names the guide", async () => {
	const guide = "plugin/publisher";
	const documentation = [
		"# Publishing",
		"   ## Release notes ##",
		"intro ".repeat(160),
		"Record the signatory and destination.",
		"   ~~~",
		"   ## Example",
		"   ~~~",
		"## Archive",
	].join("\n");
	const host = await start({ extensions: [{ name: "publisher", documentation }] });
	const chat = await host.live.runtime.createChannel({ agentId });
	const lookup = async (args: Parameters<typeof toolTurn>[3]) => {
		const reply = await toolTurn(host, chat.id, "lookup_docs", { ...args, guide });
		expect(reply.isError, reply.text).toBe(false);
		return JSON.parse(reply.text);
	};
	const result = await lookup({ action: "search", query: "publisher signatory" });
	expect(result.items).toMatchObject([{ excerpt: expect.stringContaining("signatory"), heading: "Release notes" }]);
	const outline = await lookup({ action: "outline" });
	expect(outline.items).toMatchObject([
		{ section: 1, heading: "Publishing" },
		{ section: 2, heading: "Release notes" },
		{ section: 3, heading: "Archive" },
	]);
	expect((await lookup({ action: "read", section: 2 })).text).toContain("Record the signatory");
});
