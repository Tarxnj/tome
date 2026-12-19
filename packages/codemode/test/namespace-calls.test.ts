import { expect, it } from "vitest";
import { InlineCodemodeSandbox, loadQuickJSWasm } from "../src/index.ts";

it("dispatches grouped calls, preserves the flat listing and only delegates pending members", async () => {
	const sandbox = new InlineCodemodeSandbox({
		wasm: loadQuickJSWasm(),
		tools: [
			{ name: "mcp__team__get_file", execute: () => 42 },
			{ name: "mcp__team__get_items", execute: () => 43 },
		],
	});
	const seen: string[] = [];
	try {
		const result = await sandbox.execute(
			`return [
			await tools.MCP.Team.GetFile({}),await tools.mcp__team.get_items({}),await tools.mcp__team__get_file(),
			await tools.mcp.team.reports.read({}),Object.keys(tools),ALL_TOOLS.map(t=>t.name)
		]`,
			{
				pendingNamespaces: ["mcp__team", "mcp__team__reports"],
				executePending(name, _args, ctx) {
					seen.push(`${ctx.namespace} / ${name}`);
					return 44;
				},
			},
		);
		const names = ["mcp__team__get_file", "mcp__team__get_items"];
		expect(result).toMatchObject({ ok: true, value: [42, 43, 42, 44, names, names] });
		expect(seen).toEqual(["mcp__team__reports / read"]);
		const unknown = await sandbox.execute("return tools.unknown__read({})", {
			pendingNamespaces: ["mcp__team"],
			executePending() {
				seen.push("unexpected");
			},
		});
		expect(unknown.ok).toBe(false);
		const ambiguous = await sandbox.execute("return tools.myteam__read({})", {
			pendingNamespaces: ["my_team", "myTeam"],
			executePending() {
				seen.push("ambiguous");
			},
		});
		expect(ambiguous.ok).toBe(false);
		expect(seen).toHaveLength(1);
	} finally {
		await sandbox.close();
	}
});
