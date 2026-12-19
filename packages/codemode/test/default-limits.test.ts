import { describe, expect, it } from "vitest";
import {
	DEFAULT_CODEMODE_MEMORY_LIMIT_BYTES,
	DEFAULT_CODEMODE_TIMEOUT_MS,
	InlineCodemodeSandbox,
	loadQuickJSWasm,
} from "../src/index.ts";

describe("Codemode default memory and timeout limits", () => {
	it("enforces a default memory limit that stops unbounded allocations without exhausting host RAM", async () => {
		expect(DEFAULT_CODEMODE_MEMORY_LIMIT_BYTES).toBeGreaterThan(0);
		expect(DEFAULT_CODEMODE_TIMEOUT_MS).toBeGreaterThan(0);

		const sandbox = new InlineCodemodeSandbox({ wasm: loadQuickJSWasm() });
		try {
			const result = await sandbox.execute(`
				const chunks = [];
				for (let i = 0; i < 1000; i++) {
					chunks.push("x".repeat(1024 * 1024));
				}
				return chunks.length;
			`);
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.error.message).toMatch(/out of memory/i);
			}
		} finally {
			await sandbox.close();
		}
	});

	it("enforces a timeout in deterministic start() control mode instead of defaulting to Infinity", async () => {
		const sandbox = new InlineCodemodeSandbox({ wasm: loadQuickJSWasm(), timeoutMs: 80 });
		try {
			const run = sandbox.start("while (true) {}", {
				startedAt: 1_000,
				seed: 1,
				onCall() {},
			});
			const result = await run.result;
			expect(result.ok).toBe(false);
			if (!result.ok) {
				expect(result.error.kind).toBe("timeout");
			}
		} finally {
			await sandbox.close();
		}
	});
});
