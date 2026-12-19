import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const root = fileURLToPath(new URL("../../..", import.meta.url));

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
