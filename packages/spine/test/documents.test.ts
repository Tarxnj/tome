import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Type } from "typebox";
import { expect, it } from "vitest";
import { openObservedSqliteDatabase, openDocuments, DocumentConflict } from "@tome/spine/sqlite";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { openState } from "@tome/spine/state";
const schema = Type.Object({ title: Type.String({ minLength: 1 }) }, { additionalProperties: false });
const set = (key: string, expected: number, title: string) => ({
	key,
	expected,
	kind: "set" as const,
	value: { title },
});

it("commits a typed batch once, watches another writer and keeps deletion revisions across reopen", async () => {
	const root = await mkdtemp(join(tmpdir(), "tome-docs-"));
	const path = join(root, "data.sqlite");
	const open = async () => openObservedSqliteDatabase(await openNodeSqliteDatabase(path));
	const db = await open();
	const other = await open();
	try {
		const docs = await openDocuments(db, "team", schema);
		const peer = await openDocuments(other, "team", schema);
		const hidden = await openDocuments(db, "private", schema);
		const state = await openState(docs.source("a"), { pollIntervalMs: 10 });
		try {
			expect(state.getSnapshot().value).toEqual({ revision: 0, present: false });
			const a = set("a", 0, "first");
			const committing = peer.commit([a, set("b", 0, "other")]);
			a.value.title = "late edit";
			await committing;
			await expect
				.poll(() => state.getSnapshot().value)
				.toEqual({ revision: 1, present: true, value: { title: "first" } });
			expect(await hidden.read("a")).toEqual({ revision: 0, present: false });
			await expect(docs.commit([set("b", 1, "wrong"), set("a", 0, "stale")])).rejects.toBeInstanceOf(
				DocumentConflict,
			);
			expect(await docs.read("b")).toMatchObject({ revision: 1, value: { title: "other" } });
			const races = await Promise.allSettled([
				docs.commit([set("a", 1, "first edit")]),
				peer.commit([set("a", 1, "second edit")]),
			]);
			expect(races.filter((x) => x.status === "fulfilled")).toHaveLength(1);
			await docs.commit([{ kind: "delete", key: "a", expected: 2 }]);
			await expect.poll(() => state.getSnapshot().value).toEqual({ present: false, revision: 3 });
		} finally {
			await state.close();
		}
	} finally {
		await other.close();
		await db.close();
	}
	try {
		const reopened = await open();
		try {
			const docs = await openDocuments(reopened, "team", schema);
			await expect(docs.commit([set("a", 0, "stale")])).rejects.toBeInstanceOf(DocumentConflict);
			await docs.commit([set("a", 3, "restored")]);
			expect(await docs.read("a")).toMatchObject({ revision: 4, value: { title: "restored" } });
		} finally {
			await reopened.close();
		}
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});

it("rejects malformed inputs and invalid stored values without partially writing a batch", async () => {
	const db = await openObservedSqliteDatabase(await openNodeSqliteDatabase(":memory:"));
	try {
		await expect(openDocuments(db, " ", schema)).rejects.toThrow();
		const docs = await openDocuments(db, "sample", schema);
		for (const changes of [
			[],
			[set("", 0, "a")],
			[set("a", -1, "a")],
			[set("a", 0, "a"), set("a", 1, "b")],
			[set("a", 0, "a"), set("b", 0, "")],
		]) {
			await expect(docs.commit(changes)).rejects.toThrow();
		}
		expect(await docs.read("a")).toEqual({ revision: 0, present: false });
		await docs.commit([set("a", 0, "ok")]);
		const incompatible = await openDocuments(db, "sample", Type.Integer());
		await expect(incompatible.read("a")).rejects.toThrow();
	} finally {
		await db.close();
	}
});

it("rejects document scopes and keys that SQLite would encode as another string", async () => {
	const db = await openObservedSqliteDatabase(await openNodeSqliteDatabase(":memory:"));
	try {
		const valid = await openDocuments(db, "\ufffd", schema);
		await valid.commit([set("\ufffd", 0, "private")]);
		await expect(openDocuments(db, "\ud800", schema)).rejects.toThrow(TypeError);
		expect(() => valid.source("\ud800")).toThrow(TypeError);
		await expect(valid.commit([set("\ud800", 1, "different")])).rejects.toThrow(TypeError);
		expect(await valid.read("\ufffd")).toMatchObject({ value: { title: "private" } });
	} finally {
		await db.close();
	}
});

it("rejects malformed edit kinds and opens saved documents with a read-only handle", async () => {
	const db = await openObservedSqliteDatabase(await openNodeSqliteDatabase(":memory:"));
	try {
		const docs = await openDocuments(db, "team", schema);
		await docs.commit([set("one", 0, "first")]);
		const invalid = set("one", 1, "changed");
		Object.assign(invalid, { kind: "patch" });
		await expect(docs.commit([invalid])).rejects.toThrow("Invalid document edit");
		const reader = await openObservedSqliteDatabase(db, { readOnly: true });
		try {
			const view = await openDocuments(reader, "team", schema);
			await expect(view.commit([set("one", 1, "changed")])).rejects.toThrow(/readonly/i);
			expect(await view.read("one")).toEqual({ revision: 1, present: true, value: { title: "first" } });
		} finally {
			await reader.close();
		}
	} finally {
		await db.close();
	}
});
