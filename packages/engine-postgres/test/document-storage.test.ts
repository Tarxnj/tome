import { expect, it } from "vitest";
import { applyPostgresMigrations, PostgresConversationStore, postgresStoreMigrations } from "../src/index.ts";
import { withDatabase } from "./database-fixture.ts";

it("refuses a mismatched or damaged document before returning stored content", async () => {
	await withDatabase(async (db) => {
		const store = await PostgresConversationStore.open(db);
		try {
			const identity = { scope: { kind: "session", sessionId: "room" }, name: "note", key: "" } as const;
			const record = {
				identity,
				sequence: 1,
				incarnation: 1,
				version: 1,
				history: "latest",
				forkPolicy: "current",
				retired: false,
				value: "hello",
			};
			const key = JSON.stringify(["session", "room", "note", ""]);
			await db.query(
				"INSERT INTO tome_store_documents(document_key,seq,scope_kind,scope_id,record_json) VALUES($1,1,'session','room',$2)",
				[key, JSON.stringify(record)],
			);
			await expect(store.documents.snapshot(identity)).resolves.toEqual(record);
			await expect(store.documents.snapshot(identity, { expectedIncarnation: 2 })).rejects.toThrow(
				"Document handle expired",
			);
			const later = { ...identity, key: "z" };
			await db.query(
				"INSERT INTO tome_store_documents(document_key,seq,scope_kind,scope_id,record_json) VALUES($1,2,'session','room',$2)",
				[
					JSON.stringify(["session", "room", "note", "z"]),
					JSON.stringify({ ...record, sequence: 2, identity: later }),
				],
			);
			expect((await store.documents.scan()).map((item) => item.identity)).toEqual([identity, later]);
			await db.query("UPDATE tome_store_documents SET scope_id='second' WHERE seq=2");
			if (!store.documents.scanPage) throw new Error("Missing paging support");
			await expect(
				store.documents.scanPage({ scope: { kind: "session", sessionId: "second" }, name: "note", limit: 1 }),
			).rejects.toThrow(/scope/);
			await db.query("DELETE FROM tome_store_documents WHERE seq=2");

			for (const change of [
				{ identity: null },
				{ identity: { ...identity, name: "unrelated" } },
				{ version: 0 },
				{ sequence: -1 },
				{ retired: "false" },
				{ identity: { ...identity, scope: { kind: "other" } } },
			]) {
				await db.query("UPDATE tome_store_documents SET record_json=$1", [
					JSON.stringify({ ...record, ...change }),
				]);
				await expect(store.documents.snapshot(identity)).rejects.toThrow(/document/i);
				await expect(store.documents.scan()).rejects.toThrow(/document/i);
			}
		} finally {
			await store.close();
		}
	});
});

it("upgrades a populated collection and pages its latest live documents in Unicode order", async () => {
	await withDatabase(async (db) => {
		const prefix = "archive_";
		await applyPostgresMigrations(
			db,
			"archive_schema",
			postgresStoreMigrations(prefix).filter((revision) => revision.version <= 4),
		);
		const seed = {
			identity: { scope: { kind: "session", sessionId: "room" }, name: "agenda", key: "" },
			incarnation: 1,
			version: 1,
			sequence: 1,
			history: "rewindable",
			forkPolicy: "initial",
			retired: false,
			value: "item\u0000",
		};
		await db.query(
			"INSERT INTO archive_documents(document_key,seq,scope_kind,scope_id,record_json) VALUES($1,1,'session','room',$2)",
			[JSON.stringify(["session", "room", "agenda", ""]), JSON.stringify(seed)],
		);
		await db.query("INSERT INTO archive_counters(name,value) VALUES('seq',1)");
		const store = await PostgresConversationStore.open(db, { prefix });
		try {
			expect((await db.query("SELECT to_regclass('archive_documents_page')::text AS name")).rows).toEqual([
				{ name: "archive_documents_page" },
			]);
			const collection = { scope: { kind: "session", sessionId: "room" }, name: "agenda" } as const;
			const range = { ...collection, limit: 2 };
			const data = {
				incarnation: 1,
				version: 1,
				history: "rewindable",
				forkPolicy: "initial",
				retired: false,
			} as const;
			const documents = store.documents;
			if (!documents.scanPage) throw Error("No document paging");
			for (const key of ["😀", "1", "b", "é", "𠀀"]) {
				await documents.mutate({ ...collection, key }, () => ({
					document: { ...data, value: `item\u0000${key}` },
					result: null,
				}));
			}
			await documents.mutate({ ...collection, name: "other", key: "2" }, () => ({
				document: { ...data, value: 0 },
				result: null,
			}));
			await documents.mutate({ ...collection, key: "b" }, () => ({
				document: { ...data, retired: true, value: null },
				result: null,
			}));
			await documents.mutate({ ...collection, key: "1" }, () => ({
				document: { ...data, value: "saved" },
				result: null,
			}));
			expect((await documents.scanPage(range)).map((row) => row.value)).toEqual(["item\u0000", "saved"]);
			expect((await documents.scanPage({ ...range, after: "1" })).map((row) => row.identity.key)).toEqual([
				"é",
				"😀",
			]);
			expect((await documents.scanPage({ ...range, after: "😀" })).map((row) => row.identity.key)).toEqual(["𠀀"]);
			await expect(documents.scanPage({ ...range, limit: 0 })).rejects.toThrow(/limit/);
			const single = await store.readTransaction(async (view) => {
				if (!view.documents?.scanPage) throw new Error("Missing transactional paging support");
				return view.documents.scanPage({ ...range, limit: 1, after: "1" });
			});
			expect(single.map((record) => record.identity.key)).toEqual(["é"]);
		} finally {
			await store.close();
		}
	});
});
