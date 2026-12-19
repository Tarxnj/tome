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
		controller.rollback();
	});
});
