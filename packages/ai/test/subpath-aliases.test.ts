import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { assert, expect, test } from "vitest";

const root = fileURLToPath(new URL("../../..", import.meta.url));

test("bundling the compatibility API from source keeps built-in image providers", async () => {
	const { outputFiles } = await build({
		stdin: {
			contents: `
				import { getImagesApiProvider } from "@tome/ai/compat";
				for (const api of ["openrouter-images", "openrouter-chat-images"]) {
					if (getImagesApiProvider(api)?.api !== api) throw new Error("Missing " + api);
				}`,
			resolveDir: root,
		},
		conditions: ["source"],
		bundle: true,
		platform: "node",
		format: "esm",
		write: false,
	});
	const [bundle] = outputFiles;
	assert(bundle);
	const result = spawnSync(process.execPath, ["--input-type=module"], {
		input: bundle.text,
		encoding: "utf8",
		cwd: root,
	});
	expect(result.status, result.stderr).toBe(0);
});

test.each([{ conditions: [] }, { conditions: ["--conditions=source"] }])(
	"old and descriptive AI imports share one module with %j",
	({ conditions }) => {
		const result = spawnSync(process.execPath, [...conditions, "scripts/fixtures/ai-subpath-aliases.mjs"], {
			cwd: root,
			encoding: "utf8",
		});
		expect(result.status, result.stdout + result.stderr).toBe(0);
		expect(result.stdout).toBe("Verified 14 AI subpath aliases and 6 private paths.\n");
	},
);

test.each([{ conditions: [] }, { conditions: ["--customConditions", "source"] }])(
	"old and descriptive AI imports retain their declaration contracts with %j",
	({ conditions }) => {
		const result = spawnSync(
			process.execPath,
			[
				"node_modules/typescript/bin/tsc",
				"--ignoreConfig",
				"--noEmit",
				"--strict",
				"--allowImportingTsExtensions",
				"--skipLibCheck",
				"false",
				"--module",
				"NodeNext",
				"--target",
				"ES2024",
				...conditions,
				"scripts/fixtures/ai-subpath-consumer.ts",
			],
			{ cwd: root, encoding: "utf8", timeout: 30_000 },
		);
		expect(result.status, result.stdout + result.stderr).toBe(0);
	},
);
