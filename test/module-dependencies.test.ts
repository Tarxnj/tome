import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { API } from "typescript/unstable/sync";
import { expect, test } from "vitest";
import { moduleDependencies, workspaceRuntimeViolation } from "../scripts/module-dependencies.ts";

test("package checks separate erased imports from modules a workflow actually loads", () => {
	const cwd = mkdtempSync(join(tmpdir(), "tome-imports-"));
	const config = join(cwd, "tsconfig.json");
	const file = join(cwd, "workflow.ts");
	const api = new API({ cwd });
	try {
		writeFileSync(config, JSON.stringify({ compilerOptions: { verbatimModuleSyntax: true, noLib: true } }));
		writeFileSync(
			file,
			[
				'import type { Input } from "types"; export type { Output } from "result";',
				'type Snapshot = import("snapshots").Value;',
				'import "side-effect"; import { type Trace } from "trace";',
				'export { type Action, run } from "task";',
				'const example = "import(\\"example\\")"; // require("comment")',
				'const load = () => import(`clock`); const id = require("id");',
				"const choose = (path: string) => import(path);",
			].join("\n"),
		);
		const project = api.updateSnapshot({ openProjects: [config] }).getProject(config);
		const source = project?.program.getSourceFile(file);
		if (!source) throw new Error("TypeScript did not load the test module");
		const graph = moduleDependencies(source);
		expect(graph.runtime).toEqual(new Set(["side-effect", "trace", "task", "clock", "id"]));
		expect(graph.all).toEqual(new Set([...graph.runtime, "types", "result", "snapshots"]));
		expect(graph.computed).toBe(true);
	} finally {
		api.close();
		rmSync(cwd, { recursive: true, force: true });
	}
});

test("the workspace keeps browser and server code on their own sides of the shared contract", () => {
	const web = "plugins/chat/web/card.tsx";
	const server = "plugins/chat/server/routes.ts";
	const contract = "plugins/chat/contract.ts";
	for (const [file, target] of [
		[web, "../server/routes.ts"],
		[web, "../../files/server/read.ts"],
		[web, "../../../src/storage/database.ts"],
		["web/src/app.ts", "node:fs"],
		["src/contracts/index.ts", "fs/promises"],
		[server, "../../../web/src/index.ts"],
		[server, "@/lib/client"],
		[contract, "./web/card.tsx"],
		[contract, "@tome/server"],
	] as const) {
		expect(workspaceRuntimeViolation(file, target), target).toBeTruthy();
	}
	for (const [file, target] of [
		[web, "../contract.ts"],
		[web, "@/lib/client"],
		[server, "../../files/server/read.ts"],
		[server, "node:fs"],
		[contract, "../../src/contracts/index.ts"],
		[contract, "@tome/spine/protocol"],
	] as const) {
		expect(workspaceRuntimeViolation(file, target), target).toBeUndefined();
	}
});
