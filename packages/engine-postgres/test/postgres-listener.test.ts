import { PGlite } from "@electric-sql/pglite";
import {
	fromPglite,
	PostgresDurableEngine,
	fromPgPool,
	type PgLikeClient,
	type PgLikePool,
} from "@tome/engine-postgres";
import { expect, it } from "vitest";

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
