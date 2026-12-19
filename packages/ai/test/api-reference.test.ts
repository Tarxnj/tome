import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { expect, test } from "vitest";

test("every documented root export compiles and every public runtime export is documented", async () => {
	const reference = readFileSync(new URL("../../../docs/api/ai/index.md", import.meta.url), "utf8");
	const names = [...reference.matchAll(/^\| \[`([^`]+)`\]\([^)]+\)\s*\|/gm)].map((match) => match[1]);
	expect(names.length).toBeGreaterThan(0);
	expect(new Set(names).size).toBe(names.length);
	const api = await import("../dist/index.js");
	expect(Object.keys(api).filter((name) => !names.includes(name))).toEqual([]);
	const directory = mkdtempSync(join(tmpdir(), "tome-ai-api-reference-"));
	try {
		const file = join(directory, "reference.mts");
		const entry = fileURLToPath(new URL("../dist/index.js", import.meta.url));
		writeFileSync(file, `import type { ${names.join(", ")} } from ${JSON.stringify(entry)};\n`);
		const compiler = fileURLToPath(new URL("../../../node_modules/typescript/bin/tsc", import.meta.url));
		const result = spawnSync(
			process.execPath,
			[compiler, "--ignoreConfig", "--noEmit", "--skipLibCheck", "--module", "NodeNext", "--target", "ES2023", file],
			{ encoding: "utf8", timeout: 30000 },
		);
		expect(result.status, result.stdout + result.stderr).toBe(0);
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});
