import { createModels } from "@tome/ai";
import { BACKGROUND_CONTEXT } from "@tome/spine/context";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { openNodeJsonlDatabase } from "@tome/spine/sqlite/jsonl/node";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Type } from "typebox";
import { expect, test } from "vitest";
import {
	createDocuments,
	createRuntime,
	defineDocument,
	MemoryConversationStore,
	SqliteConversationStore,
	watchDocument,
} from "../src/index.ts";
import { openNodeSqliteStore } from "../src/store/sqlite/node.ts";

const counter = defineDocument({
	name: "observed.counter",
	scope: "session",
	schema: Type.Object({ count: Type.Integer() }),
	initial: () => ({ count: 0 }),
});

for (const backend of ["memory", "sqlite", "jsonl"] as const) {
	test(`${backend} observes documents through the runtime, resumes after detach and follows retirement/incarnations`, async () => {
		const dir = await mkdtemp(join(tmpdir(), "tome-document-observation-"));
		const store =
			backend === "memory"
				? new MemoryConversationStore()
				: await SqliteConversationStore.open(
						backend === "sqlite"
							? await openNodeSqliteDatabase(join(dir, "state.sqlite"))
							: await openNodeJsonlDatabase(join(dir, "state.jsonl")),
						{ ownsDb: true },
					);
		const runtime = createRuntime({ models: createModels(), store, ownsStore: true });
		const docs = createDocuments(store);
		const handle = await docs.acquire(counter, { sessionId: "test" });
		const watch = await runtime.watchDocument(handle.identity, { pollIntervalMs: 5 });
		const collection = await runtime.watchDocuments({ scope: handle.identity.scope }, { pollIntervalMs: 5 });
		watch.start(async () => {});
		collection.start(async () => {});
		try {
			const initial = watch.value;
			const beforeDuplicate = (
				await store
					.observationSource(async (read) => read.documents?.snapshot(handle.identity))
					.read(BACKGROUND_CONTEXT)
			).cursor;
			await docs.acquire(counter, { sessionId: "test" });
			expect(
				(
					await store
						.observationSource(async (read) => read.documents?.snapshot(handle.identity))
						.read(BACKGROUND_CONTEXT)
				).cursor,
			).toEqual(beforeDuplicate);
			await docs.write(handle, { count: 1 });
			await expect.poll(() => watch.value.value?.value).toEqual({ count: 1 });
			expect(initial.value?.value).toEqual({ count: 0 });
			expect(Object.isFrozen(watch.value.value?.value)).toBe(true);
			const after = watch.value.cursor;
			await watch.stop();
			await docs.write(handle, { count: 2 });
			const resumed = await runtime.watchDocument(handle.identity, { after, pollIntervalMs: 5 });
			resumed.start(async () => {});
			expect(resumed.value.continuity).toBe("continuous");
			expect(resumed.value.value?.value).toEqual({ count: 2 });
			await docs.retire(handle);
			await expect.poll(() => resumed.value.value?.retired).toBe(true);
			await expect.poll(() => collection.value.value.length).toBe(0);
			const next = await docs.acquire(counter, { sessionId: "test" });
			await expect.poll(() => resumed.value.value?.incarnation).toBe(next.incarnation);
			expect(next.incarnation).toBe(handle.incarnation + 1);
			await runtime.close();
			expect(await resumed.closed).toEqual({ kind: "stopped" });
			expect(await collection.closed).toEqual({ kind: "stopped" });
		} finally {
			await watch.stop();
			await collection.stop();
			await runtime.close();
			await rm(dir, { recursive: true, force: true });
		}
	});
}

test("a public read-only document watcher catches another writer without opening a runtime or scheduling work", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-document-reader-"));
	const path = join(dir, "state.sqlite");
	const writer = await openNodeSqliteStore(path);
	const docs = createDocuments(writer);
	const handle = await docs.acquire(counter, { sessionId: "reader" });
	const reader = await openNodeSqliteStore(path, { mode: "read-only" });
	const watch = await watchDocument(reader, handle.identity, { pollIntervalMs: 5 });
	watch.start(async () => {});
	try {
		const readerDocuments = createDocuments(reader);
		const readHandle = await readerDocuments.open(counter, { sessionId: "reader" });
		expect(readHandle).toBeDefined();
		if (readHandle === undefined) throw new Error("Read-only document handle was not acquired");
		expect(await readerDocuments.read(readHandle)).toEqual({ count: 0 });
		await docs.write(handle, { count: 9 });
		await expect.poll(() => watch.value.value?.value).toEqual({ count: 9 });
		await expect(createDocuments(reader).write(handle, { count: 7 })).rejects.toThrow("read-only");
		expect(await docs.read(handle)).toEqual({ count: 9 });
		expect(await readerDocuments.read(readHandle)).toEqual({ count: 9 });
		await docs.retire(handle);
		expect(await readerDocuments.open(counter, { sessionId: "reader" })).toBeUndefined();
	} finally {
		await watch.stop();
		await reader.close();
		await writer.close();
		await rm(dir, { recursive: true, force: true });
	}
});

test("does not return a document subscription that finished opening during shutdown", async () => {
	const store = new MemoryConversationStore();
	const runtime = createRuntime({ models: createModels(), store });
	try {
		const handle = await createDocuments(store).acquire(counter, { sessionId: "closing" });
		const opening = expect(runtime.watchDocument(handle.identity)).rejects.toMatchObject({
			name: "RuntimeClosedError",
		});
		await Promise.all([runtime.close(), opening]);
	} finally {
		await runtime.close();
		await store.close();
	}
});
