import { expect, it, onTestFinished } from "vitest";
import { openNodeSqliteDatabase } from "../src/sqlite/node.ts";
import { resourceAccess, resourceGrants, grantActions, type SharedResources } from "../src/host/permissions.ts";

const key = { channel: "meeting", member: "reader", extension: "count", resource: "score" };
it("changes only one resource grant and lets a host transaction roll back a revoked membership", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	onTestFinished(() => db.close());
	const grants = resourceGrants("guest_grants");
	await db.exec(grants.schema);
	await grants.set(db, key, { access: "edit" });
	expect(await grants.get(db, key)).toEqual({ access: "edit" });
	await db.run("UPDATE guest_grants SET actions = ?", JSON.stringify(["unknown", 0]));
	expect(await grants.get(db, key)).toEqual({ access: "read" });
	await grants.set(db, key, { access: "edit", actions: ["increase"] });
	const other = { ...key, channel: "other" };
	await grants.set(db, other, { access: "read" });
	await expect(
		db.transaction(async (tx) => {
			await grants.set(tx, key, { access: "blocked" });
			throw Error("expired");
		}),
	).rejects.toThrow("expired");
	expect(await grants.get(db, key)).toEqual({ access: "edit", actions: ["increase"] });
	await grants.set(db, key, { access: "blocked" });
	expect(await grants.get(db, key)).toEqual({ access: "blocked" });
	await grants.set(db, key, undefined);
	expect(await grants.get(db, key)).toBeUndefined();
	expect(await grants.get(db, other)).toEqual({ access: "read" });
	await expect(grants.set(db, other, { access: "edit", actions: ["ok", "ok"] })).rejects.toThrow();
	await expect(grants.set(db, other, { access: "edit", actions: [] })).rejects.toThrow();
	expect(await grants.get(db, other)).toEqual({ access: "read" });
	expect(() => resourceGrants("unsafe; name")).toThrow();
});
it("keeps malformed or retired action selections from widening into blanket edit access", () => {
	const service: SharedResources<void> = { list: async () => [], read: async () => "", write: async () => {} };
	const item = { title: "A", id: "file" };
	expect(resourceAccess(service, item, "edit", grantActions(null))).toEqual({ access: "edit" });
	const actions = [{ id: "save", label: "Save", apply: () => "" }];
	for (const value of ["", "null", "{}", "[5]", '["save",false]', "[]", '["old"]']) {
		const allowed = grantActions(value);
		expect(resourceAccess(service, item, "edit", allowed)).toEqual({ access: "read" });
		expect(resourceAccess(service, { ...item, actions }, "edit", allowed)).toEqual({ access: "read" });
	}
});
