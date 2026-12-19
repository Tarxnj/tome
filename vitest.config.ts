import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { defineConfig } from "vitest/config";
import manifest from "./package.json" with { type: "json" };
import { typescriptSources } from "./scripts/coverage-provider.mjs";
import { workspaceSource } from "./scripts/coverage-instrument.ts";

// Leave room for the Unix socket names created by the browser and filesystem fixtures.
const parent = realpathSync(tmpdir());
const temporary = process.platform !== "win32" && Buffer.byteLength(parent) > 55 ? realpathSync("/tmp") : parent;

export default defineConfig({
	esbuild: false,
	oxc: false,
	plugins: [
		typescriptSources,
		{
			name: "workspace-test-sources",
			enforce: "pre",
			resolveId: workspaceSource,
		},
	],
	test: {
		coverage: {
			provider: "custom",
			customProviderModule: "./scripts/coverage-provider.mjs",
			include: ["packages/*/src/**/*.ts"],
			exclude: ["**/*.d.ts"],
			reporter: ["text-summary", "json-summary"],
		},
		testTimeout: 120_000,
		hookTimeout: 120_000,
		env: { TMPDIR: temporary },
		include: [
			...manifest.workspaces
				.filter((entry) => entry.startsWith("packages/"))
				.map((directory) => `${directory}/test/**/*.test.ts`),
			"test/*.test.ts",
		],
	},
});
