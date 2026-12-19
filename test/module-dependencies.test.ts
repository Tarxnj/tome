import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { API } from "typescript/unstable/sync";
import { expect, test } from "vitest";
import { moduleDependencies } from "../scripts/module-dependencies.ts";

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
