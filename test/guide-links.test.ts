import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, onTestFinished, test } from "vitest";

test("the workspace guide check follows links into the framework and counts only published plugin links", () => {
	const root = mkdtempSync(join(tmpdir(), "tome-guides-"));
	onTestFinished(() => rmSync(root, { recursive: true, force: true }));
	const cwd = join(root, "apps/workspace");
	mkdirSync(join(cwd, "plugins/notes"), { recursive: true });
	mkdirSync(join(cwd, "docs"));
	writeFileSync(join(root, "README.md"), "# Run an agent\n");
	const guide = join(cwd, "docs/source-layout.md");
	const overview = join(cwd, "README.md");
	const script = fileURLToPath(new URL("../apps/workspace/scripts/check-docs.mjs", import.meta.url));
	const check = (exitCode: number) => {
		const result = spawnSync(process.execPath, [script], { cwd, encoding: "utf8" });
		expect(result.status, result.stderr).toBe(exitCode);
		return result.stderr;
	};
	writeFileSync(guide, "## Feature index\n[Notes](../plugins/notes)\n");
	writeFileSync(overview, "[Agent](../../README.md#run-an-agent)\n");
	check(0);
	writeFileSync(overview, "[Agent](../../README.md#old-name)\n");
	expect(check(1)).toContain("../../README.md#old-name");
	writeFileSync(overview, "![](missing.png)\n");
	expect(check(1)).toContain("missing.png");
	writeFileSync(overview, "# Overview\n");
	writeFileSync(guide, "## Feature index\n```md\n[Notes](../plugins/notes)\n```\n");
	expect(check(1)).toContain("missing a link to notes");
	writeFileSync(guide, "~~~md\n## Feature index\n[Notes](../plugins/notes)\n~~~\n");
	expect(check(1)).toContain("missing a link to notes");
	writeFileSync(guide, "~~~md\n## Feature index\n~~~\n## Feature index\r\n[Notes](../plugins/notes)\r\n");
	check(0);
});
