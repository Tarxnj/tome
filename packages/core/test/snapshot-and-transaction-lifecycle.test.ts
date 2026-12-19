import { describe, expect, it } from "vitest";
import { createApplicationTransactionScope, taskTree, useApplicationTransactionScope } from "../src/engine/index.ts";
import { watchSnapshots, type ObservationFrame } from "../src/snapshots.ts";
import { OperationQueue } from "../src/sqlite/operation-queue.ts";

describe("snapshot and transaction lifecycle", () => {
	it("rejects invalid resume positions and polling intervals before attaching the observer", async () => {
		let calls = 0;
		const source = {
			async read(): Promise<never> {
				throw new Error("Unexpected read");
			},
			subscribe() {
				calls++;
				return () => {};
			},
		};
		await expect(watchSnapshots(source, { after: { source: "log", revision: -1 } })).rejects.toThrow("cursor");
		await expect(watchSnapshots(source, { pollIntervalMs: 0 })).rejects.toThrow("poll interval");
		expect(calls).toBe(0);
	});

	it("preserves reset continuity when a slow snapshot consumer folds a subsequent continuous commit", async () => {
		let revision = 0;
		let retainedFrom = 0;
		let listener: (() => void) | undefined;
		const watch = await watchSnapshots(
			{
				read: async () => ({
					cursor: { source: "s1", revision },
					retainedFrom,
					value: { revision },
				}),
				subscribe(fn) {
					listener = fn;
					return () => {
						listener = undefined;
					};
				},
			},
			{ pollIntervalMs: 60_000 },
		);
		const gate = Promise.withResolvers<void>();
		const received: ObservationFrame<{ revision: number }>[] = [];
		watch.start(async (call) => {
			if (call.kind === "value") {
				received.push(call.value);
				if (received.length === 1) await gate.promise;
			}
		});
		revision = 1;
		listener?.();
		await expect.poll(() => received.length).toBe(1);
		expect(received[0]?.continuity).toBe("continuous");

		revision = 200;
		retainedFrom = 100;
		listener?.();
		await new Promise((resolve) => setTimeout(resolve, 10));
		revision = 201;
		retainedFrom = 101;
		listener?.();
		await new Promise((resolve) => setTimeout(resolve, 10));

		gate.resolve();
		await expect.poll(() => received.length).toBe(2);
		expect(received[1]?.cursor.revision).toBe(201);
		expect(received[1]?.continuity).toBe("reset");
		await watch.stop();
	});

	it("isolates throwing rollback callbacks and sorts taskTree consistently by UTF-8 code point order", () => {
		const control = createApplicationTransactionScope({ kind: "memory", owner: {} });
		const ran: string[] = [];
		const active = useApplicationTransactionScope(control.scope);
		active.onRollback(() => {
			ran.push("first");
		});
		active.onRollback(() => {
			ran.push("throwing");
			throw new Error("rollback boom");
		});
		active.onRollback(() => {
			ran.push("last");
		});
		expect(() => control.rollback()).not.toThrow();
		expect(ran).toEqual(["last", "throwing", "first"]);

		const tree = taskTree(
			[
				{ runId: "root", workflow: "w", status: "running", blocked: [] },
				{ runId: "b", workflow: "w", status: "queued", parentRunId: "root", blocked: [] },
				{ runId: "A", workflow: "w", status: "queued", parentRunId: "root", blocked: [] },
			],
			"root",
		);
		expect(tree.nodes.map((n) => n.runId)).toEqual(["A", "b", "root"]);
	});

	it("serializes re-entrant OperationQueue.run() calls triggered synchronously before an async operation returns", async () => {
		const queue = new OperationQueue();
		const order: string[] = [];
		const gate = Promise.withResolvers<void>();
		const reentrant = Promise.withResolvers<void>();
		const entered = Promise.withResolvers<void>();
		const first = queue.run(() => {
			order.push("first-start");
			reentrant.resolve(
				queue.run(() => {
					order.push("second");
				}),
			);
			entered.resolve();
			return gate.promise.then(() => {
				order.push("first-end");
			});
		});
		await entered.promise;
		expect(order).toEqual(["first-start"]);
		gate.resolve();
		await Promise.all([first, reentrant.promise]);
		expect(order).toEqual(["first-start", "first-end", "second"]);
	});

	it("blocks apply and commit when a transaction validate hook poisons the scope", () => {
		const tx = createApplicationTransactionScope({ kind: "memory", owner: {} });
		const scope = useApplicationTransactionScope(tx.scope);
		const applied: string[] = [];
		const committed: string[] = [];
		scope.validate(() => scope.fail(new Error("poisoned in check")));
		scope.stage(() => applied.push("ran"));
		scope.afterCommit(() => committed.push("ran"));
		expect(() => tx.validate()).toThrow("poisoned in check");
		expect(() => tx.apply()).toThrow("poisoned in check");
		expect(() => tx.commit()).toThrow("poisoned in check");
		expect(applied).toEqual([]);
		expect(committed).toEqual([]);
		tx.rollback();
	});

	it("does not repeatedly re-read snapshots when retainedFrom exceeds an unchanged cursor revision", async () => {
		let pos = { cursor: { source: "s", revision: 5 }, retainedFrom: 0 };
		let reads = 0;
		const watch = await watchSnapshots(
			{
				read: async () => ({ ...pos, value: ++reads }),
				position: async () => pos,
			},
			{ pollIntervalMs: 5 },
		);
		try {
			watch.start(async () => {});
			pos = { cursor: { source: "s", revision: 5 }, retainedFrom: 6 };
			await new Promise((r) => setTimeout(r, 40));
			expect(reads).toBe(1);
		} finally {
			await watch.stop();
		}
	});
});
