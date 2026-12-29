import { describe, expect, it } from "vitest";
import {
	codemodeLimits,
	DEFAULT_CODEMODE_MEMORY_LIMIT_BYTES,
	DEFAULT_CODEMODE_TIMEOUT_MS,
	InlineCodemodeSandbox,
	loadQuickJSWasm,
} from "../src/index.ts";

describe("Codemode default memory and timeout limits", () => {
	it("enforces a default memory limit that stops unbounded allocations without exhausting host RAM", async () => {
		expect(codemodeLimits()).toEqual({ memoryLimitBytes: 64 * 1024 * 1024, timeoutMs: 30000 });
		expect(codemodeLimits({ timeoutMs: 45000 })).toEqual({
			memoryLimitBytes: DEFAULT_CODEMODE_MEMORY_LIMIT_BYTES,
			timeoutMs: 45000,
		});
		expect(codemodeLimits({ memoryLimitBytes: Infinity })).toEqual({
			memoryLimitBytes: Infinity,
			timeoutMs: DEFAULT_CODEMODE_TIMEOUT_MS,
		});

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

it("rejects invalid sandbox defaults before they can disable a limit", () => {
	const wasm = loadQuickJSWasm();
	expect(() => new InlineCodemodeSandbox({ wasm, timeoutMs: NaN })).toThrow(/timeoutMs/);
	expect(() => new InlineCodemodeSandbox({ wasm, memoryLimitBytes: -1 })).toThrow(/memoryLimitBytes/);
	expect(() => new InlineCodemodeSandbox({ wasm, memoryLimitBytes: 0 })).toThrow(/memoryLimitBytes/);
});

it("applies the same deadline rules to direct and deterministic runs", async () => {
	const sandbox = new InlineCodemodeSandbox({ wasm: loadQuickJSWasm(), timeoutMs: 1000 });
	try {
		await expect(sandbox.execute("return 1", { timeoutMs: NaN })).rejects.toThrow(/timeoutMs/);
		expect(() => sandbox.start("return 1", { startedAt: 0, seed: 1, onCall() {}, timeoutMs: -Infinity })).toThrow(
			/timeoutMs/,
		);
		await expect(sandbox.execute("return 1", { timeoutMs: Infinity })).resolves.toMatchObject({ ok: true, value: 1 });
	} finally {
		await sandbox.close();
	}
});
