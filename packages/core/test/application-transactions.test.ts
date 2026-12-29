import { describe, expect, it } from "vitest";
import { createApplicationTransactionScope, useApplicationTransactionScope } from "../src/engine/index.ts";

describe("application transaction scopes", () => {
	it("rejects copied and expired scopes and defers effects until commit", () => {
		const controller = createApplicationTransactionScope({ kind: "memory", owner: {} });
		const scope = useApplicationTransactionScope(controller.scope);
		const events: string[] = [];
		scope.validate(() => events.push("validate"));
		scope.stage(() => events.push("apply"));
		scope.afterCommit(() => events.push("commit"));
		expect(events).toEqual([]);
		expect(() => useApplicationTransactionScope({ ...controller.scope })).toThrow("Unrecognized");
		controller.validate();
		controller.apply();
		expect(events).toEqual(["validate", "apply"]);
		expect(() => useApplicationTransactionScope(controller.scope)).toThrow("no longer active");
		expect(() => scope.afterCommit(() => {})).toThrow("no longer active");
		controller.commit();
		expect(events).toEqual(["validate", "apply", "commit"]);
		expect(() => useApplicationTransactionScope(controller.scope)).toThrow("no longer active");
		expect(() => scope.stage(() => {})).toThrow("no longer active");
	});

	it("runs rollback cleanup in reverse order and never dispatches commit effects", () => {
		const controller = createApplicationTransactionScope({ kind: "memory", owner: {} });
		const scope = useApplicationTransactionScope(controller.scope);
		const events: string[] = [];
		scope.onRollback(() => events.push("first"));
		scope.onRollback(() => events.push("second"));
		scope.afterCommit(() => events.push("commit"));
		controller.rollback();
		controller.rollback();
		expect(events).toEqual(["second", "first"]);
		expect(() => scope.assertActive()).toThrow("no longer active");
	});

	it("keeps a caught admission error rollback-only", () => {
		const controller = createApplicationTransactionScope({ kind: "memory", owner: {} });
		const scope = useApplicationTransactionScope(controller.scope);
		scope.fail(new Error("admission failed"));
		scope.fail(new Error("later error"));
		expect(() => controller.validate()).toThrow("admission failed");
		expect(() => useApplicationTransactionScope(controller.scope)).toThrow("no longer active");
		expect(() => scope.stage(() => {})).toThrow("no longer active");
		controller.rollback();
	});
});

it("rejects an out-of-order or repeated commit without dispatching effects", () => {
	const tx = createApplicationTransactionScope({ kind: "memory", owner: {} });
	const scope = useApplicationTransactionScope(tx.scope);
	const events: string[] = [];
	scope.stage(() => events.push("write"));
	scope.afterCommit(() => events.push("notified"));
	expect(() => tx.apply()).toThrow();
	expect(() => tx.commit()).toThrow();
	expect(events).toEqual([]);
	tx.validate();
	expect(() => tx.commit()).toThrow();
	tx.apply();
	expect(events).toEqual(["write"]);
	tx.commit();
	expect(() => tx.commit()).toThrow("no longer active");
	expect(events).toEqual(["write", "notified"]);
});

it("seals the participant list before invoking checks and through the storage commit", () => {
	const tx = createApplicationTransactionScope({ kind: "memory", owner: {} });
	const scope = useApplicationTransactionScope(tx.scope);
	const late = () =>
		scope.stage(() => {
			throw new Error("late write");
		});
	scope.validate(() => expect(late).toThrow("no longer active"));
	tx.validate();
	expect(() => useApplicationTransactionScope(tx.scope)).toThrow("no longer active");
	expect(late).toThrow("no longer active");
	expect(() => tx.validate()).toThrow();
	tx.apply();
	tx.rollback();
	expect(() => tx.commit()).toThrow("no longer active");
});

it.each(["validate", "stage"] as const)("preserves a thrown %s error until rollback", (phase) => {
	const tx = createApplicationTransactionScope({ kind: "memory", owner: {} });
	const scope = useApplicationTransactionScope(tx.scope);
	const events: string[] = [];
	scope.onRollback(() => events.push("removed"));
	scope.afterCommit(() => events.push("notified"));
	scope[phase](() => {
		throw new Error("cannot save");
	});
	if (phase === "stage") tx.validate();
	expect(() => (phase === "stage" ? tx.apply() : tx.validate())).toThrow("cannot save");
	expect(() => tx.apply()).toThrow("cannot save");
	expect(() => tx.commit()).toThrow("cannot save");
	tx.rollback();
	expect(events).toEqual(["removed"]);
});
