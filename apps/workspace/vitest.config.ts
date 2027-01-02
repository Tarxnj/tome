import { fileURLToPath } from "node:url";
import { socketTempDir } from "../../scripts/test-temp.ts";
import { defineConfig } from "vitest/config";
import { buildPhoneWorker } from "./web/phone-worker-build.ts";

export default defineConfig({
	plugins: [
		{
			name: "phone-worker-assets",
			enforce: "pre",
			transform(code, id) {
				if (!id.endsWith("/web/public/phone-worker.js")) return;
				const digest = "sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=";
				return buildPhoneWorker(
					code,
					{
						"/offline.html": digest,
						"/assets/start-12345678.js": digest,
						"/assets/start-12345678.css": digest,
					},
					"/tome-icon.png",
				);
			},
		},
	],
	resolve: {
		alias: {
			"@": fileURLToPath(new URL("./web/src", import.meta.url)),
			"@tome/shared": fileURLToPath(new URL("./src/contracts/index.ts", import.meta.url)),
		},
	},
	test: {
		env: { TMPDIR: socketTempDir() },
		server: { deps: { external: [/\/packages\/[^/]*\/dist\//] } },
		coverage: {
			provider: "v8",
			include: [
				"cli.ts",
				"web/public/phone-worker.js",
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
		// Each of these runners also starts separate browser and agent processes.
		...(process.env.CI && ["darwin", "win32"].includes(process.platform) && { maxWorkers: 2 }),
		// Match the host fixture's readiness budget for polls that depend on a process, database or browser.
		expect: { poll: { timeout: 8_000 } },
		testTimeout: 30_000,
	},
});
