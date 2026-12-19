import { expectPresent } from "../../../test/expect-present.ts";
import { describe, expect, it } from "vitest";
import { InlineCodemodeSandbox, loadQuickJSWasm, renderDeclarations } from "../src/index.ts";
import { startVm } from "../src/sandbox/vm.ts";

describe("vm and store lifecycle", () => {
	it("preserves __proto__ as an own storeWrites.set key without mutating its prototype", async () => {
		const sandbox = new InlineCodemodeSandbox({ wasm: loadQuickJSWasm() });
		try {
			const result = await sandbox.execute('store("__proto__", { polluted: true }); return 1;');
			expect(result.ok).toBe(true);
			if (!result.ok) throw new Error("Expected success");
			expect(Object.getPrototypeOf(result.storeWrites.set)).toBe(Object.prototype);
			expect(Object.hasOwn(result.storeWrites.set, "__proto__")).toBe(true);
			expect(Object.getOwnPropertyDescriptor(result.storeWrites.set, "__proto__")?.value).toEqual({
				polluted: true,
			});
		} finally {
			await sandbox.close();
		}
	});

	it("does not prematurely time out when timeoutMs exceeds 32-bit setTimeout range", async () => {
		const sandbox = new InlineCodemodeSandbox({
			wasm: loadQuickJSWasm(),
			tools: [
				{
					name: "waitBit",
					async execute() {
						await new Promise((resolve) => setTimeout(resolve, 25));
						return "ok";
					},
				},
			],
		});
		try {
			const result = await sandbox.execute("return await tools.waitBit();", { timeoutMs: 3_000_000_000 });
			expect(result).toMatchObject({ ok: true, value: "ok" });
		} finally {
			await sandbox.close();
		}
	});

	it("does not emit idle or invoke apply on a disposed deterministic VM when queued replies follow completion", async () => {
		const wasm = await loadQuickJSWasm();
		const events: unknown[] = [];
		const session = await startVm({
			wasm,
			shouldInterrupt: () => false,
			data: {
				code: `
const p1 = tools.first();
const p2 = tools.second();
return await p1;
`,
				tools: [
					{ name: "first", jsName: "first", description: "" },
					{ name: "second", jsName: "second", description: "" },
				],
				globals: [],
				store: {},
				memoryLimitBytes: undefined,
				deterministic: { startedAt: 1000, seed: 1 },
			},
			post: (message) => {
				events.push(message);
				if (message.type === "done") session.dispose();
			},
		});
		const calls = events.filter(
			(e): e is { type: "call"; id: number; name: string } =>
				typeof e === "object" && e !== null && "type" in e && e.type === "call",
		);
		expect(calls).toHaveLength(2);
		session.deliver({ type: "result", id: expectPresent(calls[1]).id, ok: true, payload: "2", seq: 2, now: 1002 });
		session.deliver({ type: "result", id: expectPresent(calls[0]).id, ok: true, payload: "1", seq: 1, now: 1001 });
		const doneIdx = events.findIndex((e) => typeof e === "object" && e !== null && "type" in e && e.type === "done");
		expect(doneIdx).toBeGreaterThanOrEqual(0);
		expect(events.slice(doneIdx + 1)).toEqual([]);
	});

	it("preserves __proto__ in initial store snapshots and handles null-prototype tool errors without hanging", async () => {
		const sandbox = new InlineCodemodeSandbox({
			wasm: loadQuickJSWasm(),
			tools: [
				{
					name: "throwNullProto",
					execute() {
						throw Object.create(null);
					},
				},
			],
		});
		try {
			const loaded = await sandbox.execute('return load("__proto__");', {
				store: JSON.parse('{"__proto__": 123}') as Record<string, unknown>,
			});
			expect(loaded).toMatchObject({ ok: true, value: 123 });

			const errRes = await sandbox.execute("return await tools.throwNullProto();");
			expect(errRes.ok).toBe(false);
		} finally {
			await sandbox.close();
		}
	});

	it("prevents store() toJSON re-entrancy from driving total negative and rejects JS reserved keywords in renderDeclarations", async () => {
		const sandbox = new InlineCodemodeSandbox({ wasm: loadQuickJSWasm() });
		try {
			const res = await sandbox.execute(`
				for (let i = 0; i < 6; i++) {
					store("a", "x".repeat(200000));
					store("a", { toJSON() { store("a", undefined); return 1; } });
				}
				for (let i = 0; i < 6; i++) store("k" + i, "y".repeat(200000));
				return "bypassed";
			`);
			expect(res.ok).toBe(false);
			if (!res.ok) expect(res.error.message).toContain("store is full");
		} finally {
			await sandbox.close();
		}

		expect(() => renderDeclarations({ globals: [{ name: "class", execute: () => 1 }] })).toThrow(
			/Invalid global name/,
		);
	});
});
