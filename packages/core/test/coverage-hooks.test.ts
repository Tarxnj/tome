import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { assert, expect, test } from "vitest";

test.each([true, false])("tome coverage hooks attach in a child process when enabled: %s", async (enabled) => {
	const directory = await mkdtemp(join(tmpdir(), "tome-coverage-hooks-"));
	const root = fileURLToPath(new URL("../../../", import.meta.url));
	const source = new URL("../src/json.ts", import.meta.url);
	try {
		const result = await promisify(execFile)(
			process.execPath,
			[
				"--import",
				new URL("../../../scripts/coverage-node.mjs", import.meta.url).href,
				"--input-type=module",
				"--eval",
				`import {copyJson} from ${JSON.stringify(source.href)}; console.log(JSON.stringify(copyJson({tome: true})));`,
			],
			{
				timeout: 15_000,
				env: {
					...process.env,
					TOME_COVERAGE_ROOT: root,
					TOME_COVERAGE_DIRECTORY: directory,
					TOME_COVERAGE_ATTACH: enabled ? "1" : "0",
				},
			},
		);
		expect(result.stdout).toBe('{"tome":true}\n');
		const files = await readdir(directory);
		if (!enabled) {
			expect(files).toEqual([]);
			return;
		}
		expect(files).toHaveLength(1);
		assert(files[0]);
		const report: unknown = JSON.parse(await readFile(join(directory, files[0]), "utf8"));
		expect(report).toEqual(
			expect.objectContaining({
				[fileURLToPath(source).replaceAll("\\", "/")]: expect.objectContaining({
					inputSourceMap: expect.any(Object),
				}),
			}),
		);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});
