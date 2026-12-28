import { EventEmitter } from "node:events";
import { PGlite } from "@electric-sql/pglite";
import {
	fromPglite,
	PostgresDurableEngine,
	fromPgPool,
	type PgLikeClient,
	type PgLikePool,
} from "@tome/engine-postgres";
import { expect, it, vi } from "vitest";
import { withDatabase } from "./database-fixture.ts";

it("delivers a wake on the exact configured channel", async () => {
	await withDatabase(async (db) => {
		if (!db.listen || !db.notify) throw new Error("Expected LISTEN and NOTIFY");
		const messages: string[] = [];
		const stopLower = await db.listen("wakejobs", (payload) => messages.push(`lower:${payload}`));
		try {
			const stop = await db.listen("WakeJobs", (payload) => messages.push(payload));
			try {
				await db.notify("WakeJobs", "ready");
				await expect.poll(() => messages).toEqual(["ready"]);
			} finally {
				await stop();
			}
			await db.notify("WakeJobs", "late");
			await db.notify("wakejobs", "other");
			await expect.poll(() => messages).toEqual(["ready", "lower:other"]);
		} finally {
			await stopLower();
		}
	});
});

it("keeps the disposer from a listener without a separate unlisten method", async () => {
	const stop = vi.fn(async () => {});
	const listen = vi.fn(async () => stop);
	const db = fromPglite({
		listen,
		query: async () => ({ rows: [] }),
		exec: async () => {},
		transaction: async () => {
			throw new Error("Unexpected transaction");
		},
	});
	if (!db.listen) throw new Error("Expected a listener");
	const receive = vi.fn();
	const unsubscribe = await db.listen("WakeJobs", receive);
	expect(listen).toHaveBeenCalledWith("WakeJobs", receive);
	await unsubscribe();
	expect(stop).toHaveBeenCalledOnce();
});

it("releases an in-flight reconnect without listening again when the subscription closes", async () => {
	const borrowed = Promise.withResolvers<PgLikeClient>();
	const reconnecting = Promise.withResolvers<void>();
	const client = { query: vi.fn(async () => ({ rows: [] })), release: vi.fn() };
	const connection = Object.assign(new EventEmitter(), {
		async query() {
			return { rows: [] };
		},
	});
	const db = fromPgPool({
		async query() {
			return { rows: [] };
		},
		connect: vi
			.fn<PgLikePool["connect"]>()
			.mockResolvedValueOnce(connection)
			.mockImplementation(() => {
				reconnecting.resolve();
				return borrowed.promise;
			}),
	});
	if (!db.listen) throw new Error("Expected a listener");
	const receive = vi.fn();
	const stop = await db.listen("jobs", receive);
	connection.emit("notification", { channel: "other", payload: "ignore" });
	connection.emit("notification", { channel: "jobs" });
	connection.emit("end");
	await reconnecting.promise;
	const closing = stop();
	borrowed.resolve(client);
	await closing;
	expect(client.release).toHaveBeenCalledOnce();
	expect(client.query).not.toHaveBeenCalled();
	expect(receive.mock.calls).toEqual([[""]]);
}, 5000);

it("handles PostgreSQL LISTEN client error events and reconnects cleanly", async () => {
	type Listener = Parameters<NonNullable<PgLikeClient["on"]>>[1];
	type Client = { listeners: Map<string, Set<Listener>>; releasedWith?: unknown };
	const clients: Client[] = [];
	const pool: PgLikePool = {
		async query() {
			return { rows: [], rowCount: 0 };
		},
		async connect(): Promise<PgLikeClient> {
			const listeners: Client["listeners"] = new Map();
			const state: Client = { listeners };
			clients.push(state);
			return {
				async query() {
					return { rows: [], rowCount: 0 };
				},
				release(err?: unknown) {
					state.releasedWith = err;
				},
				on(event, fn) {
					let set = listeners.get(event);
					if (!set) {
						set = new Set();
						listeners.set(event, set);
					}
					set.add(fn);
				},
				off(event, fn) {
					listeners.get(event)?.delete(fn);
				},
			};
		},
	};
	const db = fromPgPool(pool);
	const received: string[] = [];
	if (!db.listen) throw new Error("The pool did not provide LISTEN");
	const unlisten = await db.listen("tome_test_wake", (payload) => received.push(payload));
	try {
		expect(clients).toHaveLength(1);
		const first = clients[0];
		if (!first) throw new Error("Expected the first listener");
		for (const fn of first.listeners.get("error") ?? []) {
			fn(new Error("connection reset"));
		}
		expect(first.releasedWith).toBeInstanceOf(Error);
		await expect.poll(() => clients.length, { timeout: 2_000 }).toBeGreaterThanOrEqual(2);
		expect(received).toContain("");
		const second = clients[1];
		if (!second) throw new Error("Expected a new listener");
		for (const fn of second.listeners.get("notification") ?? []) {
			fn({ channel: "tome_test_wake", payload: "resumed" });
		}
		expect(received).toContain("resumed");
	} finally {
		await unlisten();
	}
});

it("reports a failed peer notification without undoing the committed schedule", async () => {
	const failure = new Error("notification unavailable");
	const cleanup = new Error("listener close failed");
	const db = fromPglite(new PGlite(), { ownsClient: true });
	const errors: unknown[] = [];
	let attempts = 0;
	const engine = await PostgresDurableEngine.open(
		{
			...db,
			listen: async () => async () => {
				throw cleanup;
			},
			notify: async () => {
				attempts++;
				throw failure;
			},
		},
		{
			worker: false,
			onError: (error) => {
				errors.push(error);
				throw new Error("bad reporter");
			},
		},
	);
	try {
		const saved = await engine.createSchedule({
			scheduleId: "report",
			workflow: "weekly",
			input: null,
			spec: { kind: "interval", everyMs: 1000 },
		});
		expect(await engine.getSchedule(saved.scheduleId)).toEqual(saved);
		expect(attempts).toBe(1);
		expect(errors).toEqual([failure]);
		await engine.close();
		expect(errors).toEqual([failure, cleanup]);
	} finally {
		await engine.close();
		await db.close();
	}
});

it("preserves the first disconnect while LISTEN is in flight, even when the request resolves", async () => {
	const release = vi.fn();
	const lost = new Error("connection dropped");
	const connection = Object.assign(new EventEmitter(), {
		release,
		async query() {
			connection.emit("notification", { channel: "jobs", payload: 42 });
			connection.emit("error", lost);
			connection.emit("end");
			return { rows: [] };
		},
	});
	const db = fromPgPool({
		async query() {
			return { rows: [] };
		},
		async connect() {
			return connection;
		},
	});
	const receive = vi.fn();
	if (!db.listen) throw new Error("Expected a listener");
	await expect(db.listen("jobs", receive)).rejects.toBe(lost);
	expect(receive).not.toHaveBeenCalled();
	expect(release).toHaveBeenCalledExactlyOnceWith(lost);
	expect(connection.eventNames()).toEqual([]);
});
it("stops retrying when a pending pool reconnect fails after unsubscribe", async () => {
	vi.useFakeTimers();
	try {
		const client = Object.assign(new EventEmitter(), { query: async () => ({ rows: [] }) });
		const reconnect = Promise.withResolvers<PgLikeClient>();
		const connect = vi.fn<PgLikePool["connect"]>().mockResolvedValueOnce(client).mockReturnValue(reconnect.promise);
		const db = fromPgPool({ query: client.query, connect });
		if (!db.listen) throw new Error("Expected a listener");
		const stop = await db.listen("jobs", () => {});
		client.emit("end");
		await vi.advanceTimersByTimeAsync(100);
		expect(connect).toHaveBeenCalledTimes(2);
		const closing = stop();
		reconnect.reject(new Error("offline"));
		await closing;
		expect(vi.getTimerCount()).toBe(0);
	} finally {
		vi.useRealTimers();
	}
});

it("keeps a single LISTEN connection if the consumer throws while catching up", async () => {
	vi.useFakeTimers();
	try {
		const client = () => Object.assign(new EventEmitter(), { query: async () => ({ rows: [] }), release: vi.fn() });
		const initial = client(),
			active = client();
		const connect = vi.fn<PgLikePool["connect"]>().mockResolvedValueOnce(initial).mockResolvedValue(active);
		const onListenerError = vi.fn();
		const db = fromPgPool({ connect, query: initial.query }, { onListenerError });
		if (!db.listen) throw new Error("Expected a listener");
		const received: string[] = [];
		const stop = await db.listen("jobs", (payload) => {
			received.push(payload);
			if (!payload) throw new Error("consumer unavailable");
		});
		try {
			initial.emit("end");
			await vi.advanceTimersByTimeAsync(500);
			expect(connect).toHaveBeenCalledTimes(2);
			active.emit("notification", { channel: "jobs" });
			active.emit("notification", { channel: "jobs", payload: "ready" });
			expect(received).toEqual(["", "", "ready"]);
			expect(onListenerError).toHaveBeenCalledTimes(2);
			expect(onListenerError).toHaveBeenCalledWith(new Error("consumer unavailable"));
		} finally {
			await stop();
		}
		expect(active.release).toHaveBeenCalledOnce();
		expect(active.listenerCount("notification")).toBe(0);
	} finally {
		vi.useRealTimers();
	}
});

it("shares cleanup when two callers stop the same PostgreSQL subscription", async () => {
	const unlisten = Promise.withResolvers<void>();
	const query = vi.fn(async (statement: string) => {
		if (statement.startsWith("UNLISTEN")) await unlisten.promise;
		return { rows: [] };
	});
	const client = Object.assign(new EventEmitter(), { query, release: vi.fn() });
	const db = fromPgPool({ query, connect: async () => client });
	if (!db.listen) throw new Error("Expected a listener");
	const stop = await db.listen("jobs", () => {});
	const first = stop(),
		second = stop();
	try {
		expect(second).toBe(first);
		expect(client.release).not.toHaveBeenCalled();
	} finally {
		unlisten.resolve();
		await Promise.all([first, second]);
	}
	expect(client.release).toHaveBeenCalledOnce();
});
