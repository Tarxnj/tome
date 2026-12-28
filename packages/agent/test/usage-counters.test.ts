import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModels, type Usage } from "@tome/ai";
import { describe, expect, it } from "vitest";
import { createRuntime } from "../src/runtime/create-runtime.ts";
import type { ConversationStore } from "../src/store/conversation-store.ts";
import { MemoryConversationStore } from "../src/store/memory-conversation-store.ts";
import { addUsage } from "../src/store/submission-admission.ts";
import { openNodeSqliteStore } from "../src/store/sqlite/node.ts";

const counters = ["cacheWrite1h", "reasoning", "imageOutput"] as const;
const usage = (extra: Partial<Usage> = {}): Usage => ({
	input: 10,
	output: 5,
	cacheRead: 2,
	cacheWrite: 3,
	totalTokens: 20,
	cost: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4, total: 10 },
	...extra,
});
const optional = { cacheWrite1h: 7, reasoning: 4, imageOutput: 2 };
const twice = {
	input: 20,
	output: 10,
	cacheRead: 4,
	cacheWrite: 6,
	totalTokens: 40,
	cost: { input: 2, output: 4, cacheRead: 6, cacheWrite: 8, total: 20 },
};

it("rejects invalid usage even if another charge masks the invalid value", () => {
	const malformed = usage();
	Reflect.set(malformed.cost, "totalFromProvider", "yes");
	for (const invalid of [
		usage({ input: -1 }),
		usage({ totalTokens: 0.5 }),
		usage({ output: Number.MAX_SAFE_INTEGER + 1 }),
		usage({ cacheWrite1h: -1 }),
		usage({ reasoning: 0.5 }),
		usage({ imageOutput: Number.MAX_SAFE_INTEGER + 1 }),
		usage({ cost: { ...usage().cost, cacheRead: -0.5 } }),
		usage({ cost: { ...usage().cost, total: Infinity } }),
		malformed,
	]) {
		expect(() => addUsage(undefined, invalid)).toThrow(/usage/i);
		expect(() => addUsage(usage(optional), invalid)).toThrow(/usage/i);
		expect(() => addUsage(invalid, usage(optional))).toThrow(/usage/i);
	}
});

it("rejects unrepresentable usage totals while preserving fractional prices", () => {
	for (const field of ["input", "output", "cacheRead", "cacheWrite", "totalTokens", ...counters] as const) {
		expect(() => addUsage(usage({ [field]: Number.MAX_SAFE_INTEGER }), usage(optional))).toThrow(/usage/i);
	}
	for (const field of ["input", "output", "cacheRead", "cacheWrite", "total"] as const) {
		const large = usage({ cost: { ...usage().cost, [field]: Number.MAX_VALUE } });
		expect(() => addUsage(large, large)).toThrow(/usage/i);
	}
	const charge = usage({ cost: { ...usage().cost, total: 0.125, totalFromProvider: true } });
	expect(addUsage(undefined, charge)).toEqual(charge);
	expect(addUsage(charge, charge).cost.total).toBe(0.25);
});

it.each(["record", "append"])(
	"rolls back a caught usage failure inside a SQLite transaction (%s)",
	async (operation) => {
		const store = await openNodeSqliteStore(":memory:");
		try {
			const { id } = await store.createConversation();
			const request = { idempotencyKey: "retry" };
			const write = (target: ConversationStore, value: Usage) =>
				operation === "record"
					? target.recordUsage(id, "tools", "search", value, request)
					: target.appendEntries(id, [{ kind: "answer" }], {
							...request,
							usage: { bucket: "tools", key: "search", usage: value },
						});
			await expect(
				store.transaction(async ({ store: tx }) => {
					await expect(write(tx, usage({ output: -1 }))).rejects.toThrow(/usage/i);
				}),
			).rejects.toThrow(/usage/i);
			expect(await store.latestEntryId(id)).toBeUndefined();
			await write(store, usage());
			expect((await store.getUsage(id)).tools.search).toEqual(usage());
		} finally {
			await store.close();
		}
	},
);

for (const field of counters) {
	describe(field, () => {
		it.each([
			{ base: undefined, delta: undefined, expected: undefined },
			{ base: undefined, delta: 0, expected: 0 },
			{ base: undefined, delta: 7, expected: 7 },
			{ base: 7, delta: undefined, expected: 7 },
			{ base: 0, delta: undefined, expected: 0 },
			{ base: 7, delta: 4, expected: 11 },
		])("adds $base and $delta while preserving absence", ({ base, delta, expected }) => {
			const initial = usage(base === undefined ? {} : { [field]: base });
			const increment = usage(delta === undefined ? {} : { [field]: delta });
			const initialCopy = structuredClone(initial);
			const incrementCopy = structuredClone(increment);
			const combined = addUsage(initial, increment);
			expect(combined[field]).toBe(expected);
			expect(Object.hasOwn(combined, field)).toBe(expected !== undefined);
			const first = addUsage(undefined, increment);
			expect(first[field]).toBe(delta);
			expect(Object.hasOwn(first, field)).toBe(delta !== undefined);
			expect(initial).toEqual(initialCopy);
			expect(increment).toEqual(incrementCopy);
		});
	});
}

for (const adapter of ["memory", "sqlite"] as const) {
	it(`${adapter} preserves optional counters through appends, increments, conversation reads and runtime totals`, async () => {
		const directory = await mkdtemp(join(tmpdir(), "tome-usage-"));
		const path = join(directory, "conversation.sqlite");
		let store = adapter === "memory" ? new MemoryConversationStore() : await openNodeSqliteStore(path);
		try {
			const first = await store.createConversation();
			const second = await store.createConversation();
			for (const bucket of ["models", "tools"] as const) {
				await store.recordUsage(first.id, bucket, "old", usage());
				await store.appendEntries(first.id, [{ kind: "test.usage" }], {
					usage: { bucket, key: "reported", usage: usage(optional) },
				});
				await store.recordUsage(first.id, bucket, "zero", usage({ cacheWrite1h: 0, reasoning: 0, imageOutput: 0 }));
			}
			if (adapter === "sqlite") {
				await store.close();
				store = await openNodeSqliteStore(path);
			}
			for (const bucket of ["models", "tools"] as const) {
				const saved = (await store.getUsage(first.id))[bucket];
				expect(saved.old).toEqual(usage());
				expect(saved.reported).toEqual(usage(optional));
				expect(saved.zero).toEqual(usage({ cacheWrite1h: 0, reasoning: 0, imageOutput: 0 }));
				await store.recordUsage(first.id, bucket, "old", usage(optional));
				await store.recordUsage(first.id, bucket, "reported", usage());
				await store.recordUsage(first.id, bucket, "zero", usage());
				await store.appendEntries(second.id, [{ kind: "test.usage" }], {
					usage: { bucket, key: "reported", usage: usage(optional) },
				});
				await store.recordUsage(second.id, bucket, "reported", usage(optional));
			}
			const runtime = createRuntime({ models: createModels(), store });
			try {
				const conversation = await runtime.openConversation(first.id);
				if (!conversation) throw new Error("Created conversation was not found");
				const own = await conversation.usage();
				const total = await runtime.usage();
				for (const bucket of ["models", "tools"] as const) {
					expect(own[bucket].old).toEqual({ ...twice, ...optional });
					expect(own[bucket].reported).toEqual({ ...twice, ...optional });
					expect(own[bucket].zero).toEqual({ ...twice, cacheWrite1h: 0, reasoning: 0, imageOutput: 0 });
					expect(total[bucket].reported).toEqual({
						input: 40,
						output: 20,
						cacheRead: 8,
						cacheWrite: 12,
						totalTokens: 80,
						cacheWrite1h: 21,
						reasoning: 12,
						imageOutput: 6,
						cost: { input: 4, output: 8, cacheRead: 12, cacheWrite: 16, total: 40 },
					});
				}
			} finally {
				await runtime.close();
			}
			if (adapter === "sqlite") {
				await store.close();
				store = await openNodeSqliteStore(path);
				expect((await store.getUsage(first.id)).models.old).toEqual({ ...twice, ...optional });
				expect((await store.getUsage(second.id)).tools.reported).toEqual({
					...twice,
					cacheWrite1h: 14,
					reasoning: 8,
					imageOutput: 4,
				});
			}
		} finally {
			await store.close();
			await rm(directory, { recursive: true, force: true });
		}
	});
}

it("keeps usage receipts across memory transaction commit and rollback", async () => {
	const store = new MemoryConversationStore();
	try {
		const { id } = await store.createConversation();
		const record = (target: ConversationStore, key: string) =>
			target.recordUsage(id, "models", "default", usage(), { idempotencyKey: key });
		await record(store, "original");
		await expect(
			store.transaction(async ({ store: tx }) => {
				await record(tx, "next");
				throw new Error("retry later");
			}),
		).rejects.toThrow("retry later");
		await store.transaction(async ({ store: tx }) => {
			await record(tx, "original");
			await record(tx, "next");
		});
		await record(store, "next");
		expect((await store.getUsage(id)).models.default).toEqual(addUsage(usage(), usage()));
	} finally {
		await store.close();
	}
});
