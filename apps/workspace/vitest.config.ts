import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
	resolve: {
		alias: {
			"@": fileURLToPath(new URL("./web/src", import.meta.url)),
			"@tome/shared": fileURLToPath(new URL("./src/contracts/index.ts", import.meta.url)),
		},
	},
	test: {
		server: { deps: { external: [/\/packages\/[^/]*\/dist\//] } },
		coverage: {
			provider: "v8",
			include: [
				"cli.ts",
				"src/**/*.ts",
				"plugins/*/*.ts",
				"plugins/*/{server,web}/**/*.{ts,tsx}",
				"{web,tokens}/src/**/*.{ts,tsx}",
			],
			exclude: ["**/*.d.ts"],
			reporter: ["text-summary", "json-summary"],
		},
		include: [
			"tokens/test/**/*.test.ts",
			"test/**/*.test.ts",
			"plugins/*/test/**/*.test.ts",
			...(process.env.TOME_TEST_COVERAGE ? ["test/browser/browser-coverage.test.mjs"] : []),
		],
		// Session tests also launch real Node workers on the Windows runner.
		...(process.env.CI && process.platform === "win32" && { maxWorkers: 2 }),
		testTimeout: 30_000,
	},
});
