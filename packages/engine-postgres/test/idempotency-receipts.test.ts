import { expect, it, vi } from "vitest";
import { expectPresent } from "../../../test/expect-present.ts";
import { PostgresConversationStore, type PostgresDatabase } from "../src/index.ts";
import { suppressWrite, withDatabase } from "./database-fixture.ts";

const prefix = "receipts_";
const key = { idempotencyKey: "once", now: 10 };
const input = { type: "input", content: "first" } as const;
const start = { now: 1, runIdFactory: () => "active" };
const boundary = { ...key, runId: "active", at: "final", steeringMode: "all", followUpMode: "all" } as const;
const finish = { ...key, runId: "active", settlement: { status: "done" }, afterFailedRun: "keep" } as const;
const usage = {
	input: 1,
	output: 2,
	cacheRead: 0,
	cacheWrite: 0,
	totalTokens: 3,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

type Operation = () => Promise<unknown>;
type Scenario = {
	name: string;
	prepare: (store: PostgresConversationStore) => Promise<{ write: Operation; retry?: Operation }>;
};
const scenarios: Scenario[] = [
	{
		name: "conversation creation",
		async prepare(store) {
			return { write: () => store.createConversation(key) };
		},
	},
	{
		name: "conversation fork",
		async prepare(store) {
			const { id } = await store.createConversation();
			const entry = expectPresent((await store.appendEntries(id, [{ kind: "note" }]))[0]);
			return { write: () => store.forkConversation(id, entry.id, key) };
		},
	},
	{
		name: "entry append",
		async prepare(store) {
			const { id } = await store.createConversation();
			return {
				write: () => store.appendEntries(id, [{ kind: "note" }], key),
				retry: () => store.appendEntries(id, [{ kind: "different" }], key),
			};
		},
	},
	{
		name: "state put",
		async prepare(store) {
			const { id } = await store.createConversation();
			await store.putState(id, "value", 0);
			return { write: () => store.putState(id, "value", 1, key), retry: () => store.putState(id, "value", 2, key) };
		},
	},
	{
		name: "state update",
		async prepare(store) {
			const { id } = await store.createConversation();
			await store.putState(id, "value", 0);
			return {
				write: () => store.updateState(id, "value", () => 1, key),
				retry: () => store.updateState(id, "value", () => 2, key),
			};
		},
	},
	{
		name: "state no-op update",
		async prepare(store) {
			const { id } = await store.createConversation();
			return {
				write: () => store.updateState(id, "missing", () => undefined, key),
				retry: () => store.updateState(id, "missing", () => 2, key),
			};
		},
	},
	{
		name: "usage",
		async prepare(store) {
			const { id } = await store.createConversation();
			return { write: () => store.recordUsage(id, "tools", "read", usage, key) };
		},
	},
	{
		name: "idle boundary",
		async prepare(store) {
			const { id } = await store.createConversation();
			return { write: () => store.drainBoundary(id, boundary) };
		},
	},
	{
		name: "active boundary",
		async prepare(store) {
			const { id } = await store.createConversation();
			await store.admitSubmission(id, input, start);
			await store.admitSubmission(id, { ...input, content: "next" }, start);
			return { write: () => store.drainBoundary(id, boundary) };
		},
	},
	{
		name: "run settlement",
		async prepare(store) {
			const { id } = await store.createConversation();
			await store.admitSubmission(id, input, start);
			await store.admitSubmission(id, { ...input, content: "next" }, start);
			return { write: () => store.settleRun(id, finish) };
		},
	},
];

async function snapshot(db: PostgresDatabase, counters = true) {
	const tables = ["conversations", "entries", "state", "usage", "submissions", "idempotency", "progress"];
	if (counters) tables.push("counters");
	return Promise.all(
		tables.map(async (table) => {
			const { rows } = await db.query(`SELECT * FROM ${prefix}${table}`);
			return rows.map((row) => JSON.stringify(row)).sort();
		}),
	);
}

it.each(scenarios)(
	"rolls back $name when its idempotency receipt is suppressed, then retries once",
	async ({ prepare }) => {
		await withDatabase(async (db) => {
			const store = await PostgresConversationStore.open(db, { prefix });
			try {
				const { write, retry = write } = await prepare(store);
				const before = await snapshot(db);
				const changed = vi.fn();
				store.subscribeCommits(changed);
				const restore = await suppressWrite(db, `${prefix}idempotency`);
				await expect(write()).rejects.toThrow("idempotency receipt");
				expect(await snapshot(db)).toEqual(before);
				expect(changed).not.toHaveBeenCalled();
				await restore();
				const first = await write();
				const saved = await snapshot(db, false);
				expect(await retry()).toEqual(first);
				expect(await snapshot(db, false)).toEqual(saved);
				expect((await db.query(`SELECT result_json FROM ${prefix}idempotency`)).rows).toHaveLength(1);
			} finally {
				await store.close();
			}
		});
	},
);

it.each(["state", "usage"] as const)("does not cache success when the %s data row is suppressed", async (table) => {
	await withDatabase(async (db) => {
		const store = await PostgresConversationStore.open(db, { prefix });
		try {
			const { id } = await store.createConversation();
			const write =
				table === "state"
					? () => store.putState(id, "value", "after", { ...key, forkPolicy: "current" })
					: () => store.recordUsage(id, "tools", "read", usage, key);
			if (table === "state") await store.putState(id, "value", "before", { forkPolicy: "current" });
			else await store.recordUsage(id, "tools", "read", usage);
			const before = await snapshot(db);
			const changed = vi.fn();
			store.subscribeCommits(changed);
			const restore = await suppressWrite(db, `${prefix}${table}`);
			await expect(write()).rejects.toThrow(table);
			expect(await snapshot(db)).toEqual(before);
			expect(changed).not.toHaveBeenCalled();
			await restore();
			await write();
			const saved = await snapshot(db, false);
			await write();
			expect(await snapshot(db, false)).toEqual(saved);
		} finally {
			await store.close();
		}
	});
});

it("replays concurrent creation, append, usage and state receipts across store clients", async () => {
	await withDatabase(async (db) => {
		const stores = await Promise.all([
			PostgresConversationStore.open(db, { prefix }),
			PostgresConversationStore.open(db, { prefix }),
		]);
		try {
			const created = await Promise.all(stores.map((store) => store.createConversation(key)));
			expect(created[1]).toEqual(created[0]);
			const { id } = expectPresent(created[0]);
			const appended = await Promise.all(stores.map((store) => store.appendEntries(id, [{ kind: "note" }], key)));
			expect(appended[1]).toEqual(appended[0]);
			expect((await expectPresent(stores[0]).scanEntries({ conversationId: id }, 10)).items).toHaveLength(1);
			let calls = 0;
			const results = await Promise.all(stores.map((store) => store.updateState(id, "count", () => ++calls, key)));
			expect(results).toEqual([1, 1]);
			expect(calls).toBe(1);
			await Promise.all(stores.map((store) => store.recordUsage(id, "tools", "read", usage, key)));
			expect((await expectPresent(stores[0]).getUsage(id)).tools.read).toEqual(usage);
		} finally {
			await Promise.all(stores.map((store) => store.close()));
		}
	});
});
