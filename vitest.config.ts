import { socketTempDir } from "./scripts/test-temp.ts";
import { defineConfig } from "vitest/config";
import manifest from "./package.json" with { type: "json" };
import { typescriptSources } from "./scripts/coverage-provider.mjs";
import { workspaceSource } from "./scripts/coverage-instrument.ts";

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
		env: { TMPDIR: socketTempDir() },
		include:
			process.env.TOME_TEST_BROWSER === "1"
				? ["packages/*/test/**/*.browser.ts"]
				: [
						...manifest.workspaces
							.filter((entry) => entry.startsWith("packages/"))
							.map((directory) => `${directory}/test/**/*.test.ts`),
						"test/*.test.ts",
					],
	},
});
