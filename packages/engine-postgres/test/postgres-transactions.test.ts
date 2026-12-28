import { expectCapability } from "../../../test/expect-present.ts";
import { expect, it, vi } from "vitest";
import {
	fromPgPool,
	fromPglite,
	fromPostgresJs,
	type PgLikePool,
	type PostgresJsLike,
	toNumber,
	validatePostgresSchemaPrefix,
} from "../src/database.ts";

it("accepts PostgreSQL integer representations and rejects missing values", () => {
	for (const version of [42, 42n, "42"]) expect(toNumber(version)).toBe(42);
	expect(() => toNumber(null)).toThrow(TypeError);
});

it("discards a connection after a failed rollback and preserves the original commit error", async () => {
	const failure = new Error("commit failed");
	const lost = new Error("rollback lost its connection");
	const release = vi.fn();
	const adapter = fromPgPool({
		async query() {
			throw new Error("Expected a borrowed client");
		},
		async connect() {
			return {
				async query(statement) {
					if (statement === "COMMIT") throw failure;
					if (statement === "ROLLBACK") throw lost;
					return { rows: [] };
				},
				release,
			};
		},
	});
	await expect(adapter.transaction((tx) => tx.exec("SELECT 1"))).rejects.toBe(failure);
	expect(release).toHaveBeenCalledExactlyOnceWith(lost);
});

it("pins all transaction operations to one borrowed connection and releases it on commit or rollback", async () => {
	const events: string[] = [];
	const release = vi.fn();
	const end = vi.fn(async () => {});
	const pool: PgLikePool = {
		async query(sql, params) {
			events.push(`pool ${sql} ${params?.join(",") ?? ""}`);
			return { rows: [], rowCount: 2 };
		},
		async connect() {
			return {
				async query(sql, params) {
					events.push([sql, ...(params ?? [])].join(" "));
					return { rows: [] };
				},
				release,
			};
		},
		end,
	};
	const db = fromPgPool(pool, { ownsPool: true });
	await db.exec("prepare");
	expect((await db.query("update", ["job"])).rowCount).toBe(2);
	await db.transaction(async (tx) => {
		await tx.exec("setup");
		expect((await tx.query("select", ["abc"])).rowCount).toBe(0);
	});
	expect(events).toEqual(["pool prepare ", "pool update job", "BEGIN", "setup", "select abc", "COMMIT"]);
	expect(release).toHaveBeenCalledOnce();
	const error = new Error("interrupted");
	await expect(
		db.transaction(async (tx) => {
			await tx.query("update");
			throw error;
		}),
	).rejects.toBe(error);
	expect(events.slice(-3)).toEqual(["BEGIN", "update", "ROLLBACK"]);
	expect(release).toHaveBeenCalledTimes(2);
	expect(release).toHaveBeenLastCalledWith(error);
	await db.notify?.("active", "wake");
	expect(events.at(-1)).toContain("active,wake");
	await db.close();
	expect(end).toHaveBeenCalledOnce();
});

it("keeps postgres.js parameters, row counts, notifications and client ownership intact", async () => {
	const calls: unknown[] = [];
	const end = vi.fn(async () => {});
	const unlisten = vi.fn(async () => {});
	const client: PostgresJsLike = {
		async unsafe(sql, params) {
			calls.push([sql, params]);
			return Object.assign([], { count: 4 });
		},
		async begin(callback) {
			return callback({
				async unsafe(sql, params) {
					calls.push(["transaction", sql, params]);
					return [];
				},
			});
		},
		async listen(channel, notify) {
			notify(channel);
			return { unlisten };
		},
		end,
	};
	const db = fromPostgresJs(client);
	await db.exec("setup");
	expect((await db.query("update", ["first"])).rowCount).toBe(4);
	const count = await db.transaction(async (tx) => {
		await tx.exec("savepoint");
		return (await tx.query("read", ["second"])).rowCount;
	});
	expect(count).toBe(0);
	const receive = vi.fn();
	const stop = await expectCapability(db, "listen").listen("jobs", receive);
	expect(receive).toHaveBeenCalledWith("jobs");
	await stop();
	expect(unlisten).toHaveBeenCalledOnce();
	await expect(expectCapability(db, "notify").notify("invalid-channel")).rejects.toThrow(RangeError);
	expect(() => validatePostgresSchemaPrefix("a".repeat(41))).toThrow(RangeError);
	await expectCapability(db, "notify").notify("jobs", "next");
	expect(calls).toEqual([
		["setup", undefined],
		["update", ["first"]],
		["transaction", "savepoint", undefined],
		["transaction", "read", ["second"]],
		["SELECT pg_notify($1, $2)", ["jobs", "next"]],
	]);
	await db.close();
	expect(end).not.toHaveBeenCalled();
	await fromPostgresJs(client, { ownsClient: true }).close();
	expect(end).toHaveBeenCalledOnce();
});

it("never attempts rollback on a client returned after commit", async () => {
	const events: string[] = [];
	const pool: PgLikePool = {
		async query() {
			return { rows: [] };
		},
		async connect() {
			return {
				async query(sql) {
					events.push(sql);
					return { rows: [] };
				},
				release() {
					events.push("release");
					throw new Error("lost pool");
				},
			};
		},
	};
	await expect(fromPgPool(pool).transaction(async () => 1)).rejects.toThrow("lost pool");
	expect(events).toEqual(["BEGIN", "COMMIT", "release"]);
});

it("releases a failed LISTEN handshake once without leaving a reconnect timer", async () => {
	vi.useFakeTimers();
	try {
		const release = vi.fn();
		const disconnect = new Error("socket closed during setup");
		let error: (...args: unknown[]) => void = () => {};
		const pool: PgLikePool = {
			async query() {
				return { rows: [] };
			},
			async connect() {
				return {
					on(event, fn) {
						if (event === "error") error = fn;
					},
					async query() {
						error(disconnect);
						throw disconnect;
					},
					release,
				};
			},
		};
		await expect(expectCapability(fromPgPool(pool), "listen").listen("wake", () => {})).rejects.toBe(disconnect);
		expect(release).toHaveBeenCalledExactlyOnceWith(disconnect);
		expect(vi.getTimerCount()).toBe(0);
	} finally {
		vi.useRealTimers();
	}
});

it("discards a connection with failed UNLISTEN instead of returning a subscribed connection to the pool", async () => {
	const release = vi.fn();
	const failure = new Error("could not unsubscribe");
	const pool: PgLikePool = {
		async query() {
			return { rows: [] };
		},
		async connect() {
			return {
				async query(sql) {
					if (sql.startsWith("UNLISTEN")) throw failure;
					return { rows: [] };
				},
				release,
			};
		},
	};
	const stop = await expectCapability(fromPgPool(pool), "listen").listen("wake", () => {});
	await stop();
	await stop();
	expect(release).toHaveBeenCalledExactlyOnceWith(failure);
});

it("preserves count-free query results and keeps caller-owned clients open", async () => {
	const close = vi.fn(async () => {});
	const calls: unknown[] = [];
	const liteClient = {
		async query(sql: string, params?: readonly unknown[]) {
			calls.push([sql, params]);
			return { rows: [] };
		},
		async exec(sql: string) {
			calls.push(sql);
		},
	};
	const lite = fromPglite({ ...liteClient, transaction: async (run) => run(liteClient), close });
	const jsClient = {
		async unsafe(sql: string, params?: readonly unknown[]) {
			calls.push([sql, params]);
			return [];
		},
	};
	const js = fromPostgresJs({ ...jsClient, begin: async (run) => run(jsClient), end: close });
	const pg = fromPgPool({
		...liteClient,
		async connect() {
			return liteClient;
		},
		end: close,
	});
	for (const db of [lite, js, pg]) {
		calls.length = 0;
		expect(await db.query("SELECT 1 WHERE FALSE")).toEqual({ rows: [], rowCount: 0 });
		expect(await db.transaction((tx) => tx.query("SELECT 1 WHERE FALSE"))).toEqual({ rows: [], rowCount: 0 });
		await db.notify?.("jobs");
		expect(calls.at(-1)).toEqual(["SELECT pg_notify($1, $2)", ["jobs", ""]]);
		await db.close();
	}
	expect(lite.listen).toBeUndefined();
	expect(js.listen).toBeUndefined();
	expect(close).not.toHaveBeenCalled();
});
