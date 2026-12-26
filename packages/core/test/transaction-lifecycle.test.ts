import { describe, expect, it } from "vitest";
import { createApplicationTransactionScope, taskTree, useApplicationTransactionScope } from "../src/engine/index.ts";

describe("transaction lifecycle", () => {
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
});

it("stops later staged writes when a participant reports an error", () => {
	const tx = createApplicationTransactionScope({ kind: "memory", owner: {} });
	const participant = useApplicationTransactionScope(tx.scope);
	const calls: string[] = [];
	participant.stage(() => participant.fail(new Error("staging failed")));
	participant.stage(() => calls.push("second"));
	participant.afterCommit(() => calls.push("commit"));
	participant.onRollback(() => calls.push("undo"));
	tx.validate();
	expect(() => tx.apply()).toThrow("staging failed");
	expect(() => tx.commit()).toThrow("staging failed");
	tx.rollback();
	expect(calls).toEqual(["undo"]);
});
