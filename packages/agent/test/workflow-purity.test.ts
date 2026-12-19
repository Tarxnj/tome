import { expectPresent } from "../../../test/expect-present.ts";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { buildSync } from "esbuild";
import { expect, test } from "vitest";

test("built-in workflows bundle without platform dependencies or host I/O", () => {
	const entry = fileURLToPath(new URL("../src/workflows/index.ts", import.meta.url));
	const result = buildSync({
		entryPoints: [entry],
		bundle: true,
		platform: "neutral",
		format: "esm",
		write: false,
		metafile: true,
	});
	expect(result.errors).toEqual([]);
	expect(result.warnings).toEqual([]);
	const inputs = Object.keys(result.metafile.inputs).map((input) => input.replaceAll("\\", "/"));
	expect(inputs.length).toBeGreaterThanOrEqual(4);
	const sourceDir = fileURLToPath(new URL("../src/", import.meta.url));
	for (const input of inputs) {
		expect(path.resolve(input).startsWith(sourceDir)).toBe(true);
	}
	expect(inputs).toEqual(
		expect.arrayContaining([
			expect.stringMatching(/packages\/agent\/src\/turns\/agent-loop\.ts$/),
			expect.stringMatching(/packages\/agent\/src\/compaction\/context-compaction\.ts$/),
			expect.stringMatching(/packages\/agent\/src\/tools\/nested-tool-workflow\.ts$/),
		]),
	);
	expect(Object.values(result.metafile.outputs).flatMap((output) => output.imports)).toEqual([]);
	const code = new TextDecoder().decode(expectPresent(result.outputFiles[0]).contents);
	expect(code).not.toMatch(/\brequire\s*\(/);
	expect(code).not.toMatch(/node:/);
	expect(code).toContain("tome.agentLoop");
	expect(code).toContain("tome.contextCompaction");
});

test("waitForAnyChild is available directly from the pure workflows entry", () => {
	const result = buildSync({
		stdin: {
			contents: 'import { waitForAnyChild } from "./index.ts"; export const choose = waitForAnyChild;',
			resolveDir: fileURLToPath(new URL("../src/workflows/", import.meta.url)),
			loader: "ts",
		},
		bundle: true,
		platform: "neutral",
		format: "esm",
		write: false,
		metafile: true,
	});
	expect(result.errors).toEqual([]);
	expect(result.warnings).toEqual([]);
	expect(Object.values(result.metafile.outputs).flatMap((output) => output.imports)).toEqual([]);
});
