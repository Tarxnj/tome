import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "vitest";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import type { SqliteDatabase, SqliteValue } from "@tome/spine/sqlite";
import { expectCapability } from "../../../test/expect-present.ts";
import { openCloudflareOwnership } from "../src/index.ts";

const parent = { workflow: "parent", input: null };
const child = { workflow: "child", input: { value: 1 }, parentRunId: "parent", parentClosePolicy: "cancel" } as const;

it("retains a pending activity payload after closing and reopening its SQLite connection", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tome-activity-"));
	const filename = join(directory, "ownership.sqlite");
	let db = await openNodeSqliteDatabase(filename);
	try {
		const owner = await openCloudflareOwnership(db);
		await owner.reserve("parent", parent);
		await expectCapability(owner, "openActivity").openActivity("parent", "send");
		const request = { ...child, input: { value: 1 } };
		await expectCapability(owner, "reserveActivityChild").reserveActivityChild(
			"parent",
			"send",
			"work",
			"first",
			request,
		);
		request.input.value = 9;
		await db.close();
		db = await openNodeSqliteDatabase(filename);
		const reopened = await openCloudflareOwnership(db);
		assert.deepEqual(await expectCapability(reopened, "openActivity").openActivity("parent", "send"), {
			attempt: 2,
			children: [{ key: "work", runId: "first" }],
		});
		assert.deepEqual(
			await expectCapability(reopened, "reserveActivityChild").reserveActivityChild(
				"parent",
				"send",
				"work",
				"new",
				{ ...child, input: { value: 2 } },
			),
			{
				runId: "first",
				pending: child,
			},
		);
		assert.equal(await reopened.accepting("new"), false);
	} finally {
		await db.close();
		await rm(directory, { recursive: true, force: true });
	}
});

it("atomically captures the first activity claim and restores it through another coordinator", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		const owner = await openCloudflareOwnership(db);
		const open = expectCapability(owner, "openActivity").openActivity;
		const reserve = expectCapability(owner, "reserveActivityChild").reserveActivityChild;
		await owner.reserve("parent", parent);
		assert.deepEqual(await open("parent", "send"), { attempt: 1, children: [] });
		const [first, duplicate] = await Promise.all([
			reserve("parent", "send", "work", "first", child),
			reserve("parent", "send", "work", "second", { ...child, input: { value: 2 } }),
		]);
		assert.deepEqual(first, { runId: "first", pending: child });
		assert.deepEqual(duplicate, first);
		assert.equal(await owner.accepting("second"), false);
		await owner.started("first");
		const reopened = await openCloudflareOwnership(db);
		assert.deepEqual(await expectCapability(reopened, "openActivity").openActivity("parent", "send"), {
			attempt: 2,
			children: [{ key: "work", runId: "first" }],
		});
		assert.deepEqual(
			await expectCapability(reopened, "reserveActivityChild").reserveActivityChild(
				"parent",
				"send",
				"work",
				"third",
				child,
			),
			{ runId: "first" },
		);
		await expectCapability(reopened, "forgetActivityChildren").forgetActivityChildren("parent", "send", ["work"]);
		assert.deepEqual(await open("parent", "send"), { attempt: 3, children: [] });
		assert.equal((await reserve("parent", "send", "work", "replacement", child)).runId, "replacement");
	} finally {
		await db.close();
	}
});

it("separates activity addresses and rejects a foreign child without leaving a claim", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		const owner = await openCloudflareOwnership(db);
		const open = expectCapability(owner, "openActivity").openActivity;
		const reserve = expectCapability(owner, "reserveActivityChild").reserveActivityChild;
		await owner.reserve("parent", parent);
		await owner.reserve("foreign", parent);
		await open("parent", "a:b");
		await open("parent", "a");
		assert.equal((await reserve("parent", "a:b", "c", "first", child)).runId, "first");
		assert.equal((await reserve("parent", "a", "b:c", "second", child)).runId, "second");
		await assert.rejects(reserve("parent", "a", "foreign", "foreign", child), /different owner/);
		assert.deepEqual((await open("parent", "a")).children, [{ key: "b:c", runId: "second" }]);
		await assert.rejects(
			reserve("parent", "a", "wrong-parent", "new", { ...child, parentRunId: "foreign" }),
			/must be owned/,
		);
		await assert.rejects(
			reserve("parent", "a", "detached", "new", { ...child, parentClosePolicy: "abandon" }),
			/must be owned/,
		);
		await assert.rejects(reserve("parent", "not-open", "work", "unreserved", child), /foreign key/i);
		assert.equal(await owner.accepting("unreserved"), false);
		await owner.seal("parent");
		await assert.rejects(open("parent", "a"), /owner is closed/);
		await assert.rejects(reserve("parent", "a", "late", "late", child), /owner is closed/);
		assert.equal(await owner.accepting("late"), false);
	} finally {
		await db.close();
	}
});

it("validates activity RPC addresses before mutating the coordinator", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		const owner = await openCloudflareOwnership(db);
		const open = expectCapability(owner, "openActivity").openActivity;
		const reserve = expectCapability(owner, "reserveActivityChild").reserveActivityChild;
		const forget = expectCapability(owner, "forgetActivityChildren").forgetActivityChildren;
		await owner.reserve("parent", parent);
		for (const invalid of [3, "", "\0", "\ud800"]) {
			await assert.rejects(Reflect.apply(open, owner, ["parent", invalid]), /Activity key/);
			await assert.rejects(
				Reflect.apply(reserve, owner, ["parent", "send", invalid, "child", child]),
				/Activity key/,
			);
			await assert.rejects(Reflect.apply(forget, owner, ["parent", "send", [invalid]]), /Activity key/);
		}
		for (const invalid of ["", "\0", "\ud800"]) {
			await assert.rejects(open(invalid, "send"), /Run ID/);
			await assert.rejects(reserve(invalid, "send", "work", "child", child), /Run ID/);
			await assert.rejects(forget(invalid, "send", []), /Run ID/);
		}
		await forget("parent", "send", []);
		assert.deepEqual(await open("parent", "send"), { attempt: 1, children: [] });
	} finally {
		await db.close();
	}
});

it("rolls back an activity admission when its stored attempt is unsafe or the adapter loses the returned row", async () => {
	const db = await openNodeSqliteDatabase(":memory:");
	try {
		const owner = await openCloudflareOwnership(db);
		const open = expectCapability(owner, "openActivity").openActivity;
		await owner.reserve("parent", parent);
		await open("parent", "send");
		await db.run("UPDATE tome_workflow_activities SET attempts=?", Number.MAX_SAFE_INTEGER);
		await assert.rejects(open("parent", "send"), { code: "ERR_OUT_OF_RANGE" });
		assert.deepEqual(
			(await db.all("SELECT attempts FROM tome_workflow_activities")).map((row) => ({ ...row })),
			[{ attempts: Number.MAX_SAFE_INTEGER }],
		);
		await db.run("UPDATE tome_workflow_activities SET attempts=-2");
		await assert.rejects(open("parent", "send"), /Invalid stored activity attempt/);
		let returnAsReal = false;
		const missingResult: SqliteDatabase = {
			exec: db.exec.bind(db),
			run: db.run.bind(db),
			runCounted: db.runCounted.bind(db),
			get: db.get.bind(db),
			all: db.all.bind(db),
			close: db.close.bind(db),
			transaction: (work) =>
				db.transaction((tx) =>
					work({
						exec: tx.exec.bind(tx),
						run: tx.run.bind(tx),
						runCounted: tx.runCounted.bind(tx),
						get: tx.get.bind(tx),
						async all<T extends object>(sql: string, ...params: SqliteValue[]): Promise<T[]> {
							const query = returnAsReal
								? sql.replace("RETURNING attempts", "RETURNING CAST(attempts AS REAL) AS attempts")
								: sql;
							const rows = await tx.all<T>(query, ...params);
							return !returnAsReal && sql.includes("RETURNING attempts") ? [] : rows;
						},
					}),
				),
		};
		const broken = await openCloudflareOwnership(missingResult);
		await assert.rejects(
			expectCapability(broken, "openActivity").openActivity("parent", "new"),
			/Invalid stored activity attempt/,
		);
		assert.deepEqual(
			(await db.all("SELECT step_key FROM tome_workflow_activities")).map((row) => ({ ...row })),
			[{ step_key: "send" }],
		);
		returnAsReal = true;
		await db.run("UPDATE tome_workflow_activities SET attempts=?", Number.MAX_SAFE_INTEGER);
		await assert.rejects(
			expectCapability(broken, "openActivity").openActivity("parent", "send"),
			/Invalid stored activity attempt/,
		);
	} finally {
		await db.close();
	}
});
