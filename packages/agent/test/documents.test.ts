import { deferredDocumentCases } from "../../../test/deferred-document-cases.ts";
import { assertPresent, expectPresent } from "../../../test/expect-present.ts";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { useApplicationTransactionScope } from "@tome/core/engine";
import { Type } from "typebox";
import { flushDeferredDocuments } from "../src/documents/index.ts";
import { saveStreamProgress } from "../src/store/stream-checkpoints.ts";
import { describe, expect, it, vi } from "vitest";
import {
	createDocuments,
	defineDocument,
	MemoryConversationStore,
	SqliteConversationStore,
	openDeferredDocument,
	watchDocument,
	watchDocuments,
} from "../src/index.ts";

it("lets custom stores without document storage use the same shutdown path", async () => {
	await flushDeferredDocuments({}, { closing: true });
});

const countSchema = Type.Object({ count: Type.Integer() }, { additionalProperties: false });
const counter = defineDocument({
	name: "counter",
	scope: "conversation",
	schema: countSchema,
	initial: () => ({ count: 0 }),
});

for (const backend of ["memory", "sqlite"] as const) {
	describe(`${backend} documents`, () => {
		async function openStore() {
			return backend === "memory"
				? new MemoryConversationStore()
				: await SqliteConversationStore.open(await openNodeSqliteDatabase(":memory:"), { ownsDb: true });
		}
		deferredDocumentCases(async (run) => {
			const store = await openStore();
			try {
				await run(store);
			} finally {
				await store.close();
			}
		});
		async function setup() {
			const store = await openStore();
			return { store, docs: createDocuments(store), conversation: await store.createConversation() };
		}
		it("reserves the empty key for singleton documents and rejects lossy keys", async () => {
			const { store, docs, conversation } = await setup();
			try {
				const page = defineDocument({ ...counter, name: "page", keyed: true });
				const open = async (key: string) => docs.create(page, { conversationId: conversation.id, key });
				for (const key of ["", "a\0b", "\ud800", "\udc00"]) await expect(open(key)).rejects.toThrow(TypeError);
				const saved = await open("\ufffd");
				expect(await docs.read(saved)).toEqual({ count: 0 });
			} finally {
				await store.close();
			}
		});
		it("coalesces concurrent stream saves and drains infinite deadlines at store shutdown", async () => {
			const { store, docs, conversation } = await setup();
			const write = (key: string) =>
				saveStreamProgress(store, conversation.id, "run", key, {
					kind: "tool",
					stepKey: key,
					callId: key,
					toolName: "test",
					output: key,
					droppedBytes: 0,
					droppedLines: 0,
				});
			const tx = vi.spyOn(store, "transaction");
			await Promise.all([write("a"), write("b")]);
			expect(tx).toHaveBeenCalledTimes(1);
			expect((await store.getProgress(conversation.id, "run", "b"))?.payload).toMatchObject({ output: "b" });
			const h = await docs.create(defineDocument({ ...counter, history: "latest", forkPolicy: "initial" }), {
				conversationId: conversation.id,
			});
			const writer = await openDeferredDocument(store, h, { withinMs: Infinity });
			writer.write({ count: 6 });
			await store.close();
			expect(tx).toHaveBeenCalledTimes(2);
			tx.mockRestore();
		});
		it("refuses local edits when the store starts closing and drains already accepted edits", async () => {
			const { store, docs, conversation } = await setup();
			const handle = await docs.create(defineDocument({ ...counter, history: "latest", forkPolicy: "initial" }), {
				conversationId: conversation.id,
			});
			const writer = await openDeferredDocument(store, handle, { withinMs: Infinity });
			writer.write({ count: 1 });
			const close = store.close();
			try {
				expect(() => writer.write({ count: 2 })).toThrow(/clos/i);
				expect(writer.read()).toEqual({ count: 1 });
			} finally {
				await close;
			}
			expect(() => writer.update(() => ({ count: 3 }))).toThrow(/clos/i);
			await expect(writer.commitWith(async () => 0)).rejects.toThrow(/clos/i);
			await expect(openDeferredDocument(store, handle)).rejects.toThrow(/clos/i);
			await writer.close();
		});
		it("drains edits produced by a queued transaction before a flush returns", async () => {
			const { store, docs, conversation } = await setup();
			try {
				const handle = await docs.create(defineDocument({ ...counter, history: "latest", forkPolicy: "initial" }), {
					conversationId: conversation.id,
				});
				const writer = await openDeferredDocument(store, handle, { withinMs: Infinity });
				const save = writer.commitWith(async () => {
					writer.write({ count: 2 });
				});
				await Promise.all([save, flushDeferredDocuments(store)]);
				expect(await docs.readLive(handle)).toEqual({ value: { count: 2 }, pending: false });
			} finally {
				await store.close();
			}
		});
		it("exposes a flushed document to a reader queued behind the same commit", async () => {
			const { store, docs, conversation } = await setup();
			try {
				const handle = await docs.create(defineDocument({ ...counter, history: "latest", forkPolicy: "initial" }), {
					conversationId: conversation.id,
				});
				const writer = await openDeferredDocument(store, handle, { withinMs: Infinity });
				writer.write({ count: 1 });
				const entered = Promise.withResolvers<void>();
				const release = Promise.withResolvers<void>();
				const committing = writer.commitWith(async () => {
					entered.resolve();
					await release.promise;
				});
				await entered.promise;
				const queued = store.transaction(async (tx) => tx.documents.read(handle));
				release.resolve();
				const [, read] = await Promise.all([committing, queued]);
				expect(read).toEqual({ count: 1 });
				expect((await docs.readLive(handle)).pending).toBe(false);
			} finally {
				await store.close();
			}
		});
		it("groups all pending documents at the first deadline with one sequence", async () => {
			const { store, docs, conversation } = await setup();
			try {
				const create = (name: string) =>
					docs.create(defineDocument({ ...counter, name, history: "latest", forkPolicy: "initial" }), {
						conversationId: conversation.id,
					});
				const a = await create("early"),
					b = await create("late");
				const early = await openDeferredDocument(store, a, { withinMs: 5 });
				const late = await openDeferredDocument(store, b, { withinMs: Infinity });
				late.write({ count: 2 });
				early.write({ count: 1 });
				late.write({ count: 3 });
				await expect.poll(async () => (await docs.read(a)).count).toBe(1);
				expect((await docs.read(b)).count).toBe(3);
				expect((await docs.snapshot(b)).sequence).toBe((await docs.snapshot(a)).sequence);
				await Promise.all([early.close(), late.close()]);
			} finally {
				await store.close();
			}
		});
		it("enlists only a transaction's dependencies and retains them on rollback", async () => {
			const { store, docs, conversation } = await setup();
			try {
				const create = (name: string) =>
					docs.create(defineDocument({ ...counter, name, history: "latest", forkPolicy: "initial" }), {
						conversationId: conversation.id,
					});
				const a = await create("input"),
					b = await create("unrelated"),
					c = await create("output");
				const first = await openDeferredDocument(store, a, { withinMs: Infinity });
				const second = await openDeferredDocument(store, b, { withinMs: Infinity });
				first.write({ count: 5 });
				second.write({ count: 7 });
				await expect(
					store.transaction(async (tx) => {
						expect(await tx.documents.read(a)).toEqual({ count: 5 });
						throw Error("rollback");
					}),
				).rejects.toThrow("rollback");
				expect((await docs.read(a)).count).toBe(0);
				expect((await docs.readLive(a)).pending).toBe(true);
				await store.transaction(async (tx) => {
					const [left, right] = await Promise.all([tx.documents.read(a), tx.documents.read(a)]);
					first.write({ count: 6 });
					await tx.documents.write(c, { count: left.count + right.count });
				});
				expect((await docs.read(c)).count).toBe(10);
				expect((await docs.snapshot(c)).sequence).toBe((await docs.snapshot(a)).sequence);
				expect((await docs.read(a)).count).toBe(5);
				expect(await docs.readLive(a)).toEqual({ value: { count: 6 }, pending: true });
				expect((await docs.read(b)).count).toBe(0);
				await first.close();
				await second.close();
			} finally {
				await store.close();
			}
		});
		it("does not let an older draft replace another value saved at the same sequence", async () => {
			const { store, docs, conversation } = await setup();
			try {
				const h = await docs.create(defineDocument({ ...counter, history: "latest", forkPolicy: "initial" }), {
					conversationId: conversation.id,
				});
				const draft = await openDeferredDocument(store, h, { withinMs: Infinity });
				draft.write({ count: 1 });
				await store.transaction(async (tx) => {
					expect(await tx.documents.read(h)).toEqual({ count: 1 });
					await tx.documents.write(h, { count: 2 });
				});
				draft.write({ count: 3 });
				expect(await docs.readLive(h)).toEqual({ value: { count: 2 }, pending: false });
				await expect(draft.close()).rejects.toThrow("Document changed");
				expect(await docs.read(h)).toEqual({ count: 2 });
			} finally {
				await store.close();
			}
		});
		it("shows pending progress to live readers without advancing the durable cursor", async () => {
			const { store, docs, conversation } = await setup();
			const progress = defineDocument({ ...counter, history: "latest", forkPolicy: "initial" });
			const address = { conversationId: conversation.id };
			const handle = await docs.create(progress, address);
			const reader = createDocuments(store);
			const other = await reader.acquire(progress, address);
			const draft = await openDeferredDocument(store, handle, { withinMs: Infinity });
			const live = await watchDocument(store, handle.identity, { includePending: true });
			const saved = await watchDocument(store, handle.identity);
			live.start(async () => {});
			saved.start(async () => {});
			try {
				const cursor = live.value.cursor;
				draft.write({ count: 1 });
				const view = await reader.readLive(other);
				expect(view).toEqual({ value: { count: 1 }, pending: true });
				view.value.count = 99;
				expect(draft.read().count).toBe(1);
				await expect.poll(() => live.value.value?.pending).toBe(true);
				expect(live.value.cursor).toEqual(cursor);
				expect(live.value.value?.value).toEqual({ count: 1 });
				expect(saved.value.value?.value).toEqual({ count: 0 });
				const all = await watchDocuments(store, { scope: handle.identity.scope }, { includePending: true });
				all.start(async () => {});
				try {
					expect(all.value.value[0]).toMatchObject({ pending: true, value: { count: 1 } });
					await expect(
						draft.commitWith(async () => {
							throw new Error("rollback");
						}),
					).rejects.toThrow("rollback");
					expect((await reader.readLive(other)).pending).toBe(true);
					const flushing = draft.flush();
					draft.write({ count: 2 });
					await flushing;
					expect(await reader.readLive(other)).toEqual({ value: { count: 2 }, pending: true });
					expect(await docs.read(handle)).toEqual({ count: 1 });
					await expect.poll(() => all.value.value[0]?.value).toEqual({ count: 2 });
					await draft.close();
					await expect.poll(() => live.value.value?.pending).toBeUndefined();
					await expect.poll(() => all.value.value[0]?.pending).toBeUndefined();
					expect(await reader.readLive(other)).toEqual({ value: { count: 2 }, pending: false });
					expect(live.value.cursor).not.toEqual(cursor);
				} finally {
					await all.stop();
				}
			} finally {
				await live.stop();
				await saved.stop();
				await store.close();
			}
		});
		it("isolates pending writers and drops stale progress after a conflicting commit", async () => {
			const { store, docs, conversation } = await setup();
			try {
				const definition = defineDocument({ ...counter, history: "latest", forkPolicy: "initial" });
				const handle = await docs.create(definition, { conversationId: conversation.id });
				const first = await openDeferredDocument(store, handle, { withinMs: Infinity });
				const second = await openDeferredDocument(store, handle, { withinMs: Infinity });
				first.write({ count: 1 });
				expect(() => second.write({ count: 2 })).toThrow("pending writer");
				expect(second.read()).toEqual({ count: 0 });
				await second.close();
				expect((await docs.readLive(handle)).pending).toBe(true);
				await docs.write(handle, { count: 3 });
				expect(await docs.readLive(handle)).toEqual({ value: { count: 3 }, pending: false });
				const fresh = await openDeferredDocument(store, handle, { withinMs: Infinity });
				fresh.write({ count: 4 });
				expect(() => first.write({ count: 5 })).toThrow("changed");
				await expect(first.close()).rejects.toThrow("changed");
				expect(await docs.readLive(handle)).toEqual({ value: { count: 4 }, pending: true });
				await fresh.close();
				expect(await docs.read(handle)).toEqual({ count: 4 });
			} finally {
				await store.close();
			}
		});
		it("keeps later edits pending when a clean writer commits a related record", async () => {
			const { store, docs, conversation } = await setup();
			try {
				const address = { conversationId: conversation.id };
				const handle = await docs.create(
					defineDocument({ ...counter, history: "latest", forkPolicy: "initial" }),
					address,
				);
				const related = await docs.create(defineDocument({ ...counter, name: "summary" }), address);
				const draft = await openDeferredDocument(store, handle, { withinMs: Infinity });
				const saving = draft.commitWith(async (tx) => {
					const { count } = await tx.documents.read(handle);
					await tx.documents.write(related, { count: count + 1 });
				});
				draft.write({ count: 5 });
				await saving;
				expect(await docs.read(related)).toEqual({ count: 1 });
				expect(await docs.read(handle)).toEqual({ count: 0 });
				expect(await docs.readLive(handle)).toEqual({ value: { count: 5 }, pending: true });
				await draft.close();
				expect(await docs.read(handle)).toEqual({ count: 5 });
			} finally {
				await store.close();
			}
		});
		it("rolls back related writes together and lets a failed progress commit retry", async () => {
			const { store, docs, conversation } = await setup();
			try {
				const address = { conversationId: conversation.id };
				const record = await docs.create(counter, address);
				await expect(openDeferredDocument(store, record)).rejects.toThrow("latest-only");
				const handle = await docs.create(
					defineDocument({ ...counter, name: "progress", history: "latest", forkPolicy: "initial" }),
					address,
				);
				await expect(openDeferredDocument(store, handle, { withinMs: -1 })).rejects.toThrow("interval");
				const buffer = await openDeferredDocument(store, handle, { withinMs: Infinity });
				buffer.write({ count: 3 });
				await expect(
					buffer.commitWith(async (tx) => {
						await tx.documents.write(record, await tx.documents.read(handle));
						throw new Error("interrupted");
					}),
				).rejects.toThrow("interrupted");
				expect((await docs.read(record)).count).toBe(0);
				expect((await docs.read(handle)).count).toBe(0);
				expect(buffer.read().count).toBe(3);
				await expect(buffer.commitWith((tx) => tx.documents.write(handle, { count: 9 }))).rejects.toThrow(
					"deferred writer",
				);
				expect((await docs.read(handle)).count).toBe(0);
				await expect(
					buffer.commitWith(async (tx) => {
						await tx.documents.write(record, await tx.documents.read(handle));
						return "stored";
					}),
				).resolves.toBe("stored");
				expect((await docs.read(record)).count).toBe(3);
				expect((await docs.read(handle)).count).toBe(3);
				await buffer.close();
			} finally {
				await store.close();
			}
		});
		it("coalesces local progress, flushes on close and never replaces a competing writer", async () => {
			const { store, docs, conversation } = await setup();
			try {
				const progress = defineDocument({ ...counter, history: "latest", forkPolicy: "initial" });
				const handle = await docs.create(progress, { conversationId: conversation.id });
				const draft = await openDeferredDocument(store, handle, { withinMs: Infinity });
				const other = await openDeferredDocument(store, handle, { withinMs: Infinity });
				const seen: number[] = [];
				const stop = draft.subscribe((value) => seen.push(value.count));
				draft.write({ count: 1 });
				draft.update((value) => ({ count: value.count + 1 }));
				stop();
				expect(seen).toEqual([1, 2]);
				expect(draft.read().count).toBe(2);
				expect(() => draft.write({ count: 0.5 })).toThrow();
				expect(await docs.read(handle)).toEqual({ count: 0 });
				const first = draft.flush();
				draft.write({ count: 3 });
				await Promise.all([first, draft.close()]);
				expect(await docs.read(handle)).toEqual({ count: 3 });
				expect(() => draft.write({ count: 4 })).toThrow("closed");
				other.write({ count: 8 });
				await expect(other.close()).rejects.toThrow("changed");
				expect(await docs.read(handle)).toEqual({ count: 3 });
			} finally {
				await store.close();
			}
		});
		it("lets a deferred document observer detach and reattach during delivery", async () => {
			const { store, docs, conversation } = await setup();
			try {
				const progress = defineDocument({ ...counter, history: "latest", forkPolicy: "initial" });
				const handle = await docs.create(progress, { conversationId: conversation.id });
				const writer = await openDeferredDocument(store, handle, { withinMs: Infinity });
				const seen: number[] = [];
				const listener = (value: { count: number }) => seen.push(value.count);
				writer.subscribe((value) => {
					if (value.count === 1) {
						release();
						writer.subscribe(listener);
					}
				});
				const release = writer.subscribe(listener);
				writer.write({ count: 1 });
				release();
				writer.write({ count: 2 });
				await writer.close();
				expect(seen).toEqual([2]);
			} finally {
				await store.close();
			}
		});
		it("isolates a failed listener from the remaining listeners and the stored edit", async () => {
			const { store, docs, conversation } = await setup();
			try {
				const handle = await docs.create(defineDocument({ ...counter, history: "latest", forkPolicy: "initial" }), {
					conversationId: conversation.id,
				});
				const faults: unknown[] = [];
				const writer = await openDeferredDocument(store, handle, {
					withinMs: Infinity,
					onError(error) {
						faults.push(error);
						throw new Error("Reporter failed");
					},
				});
				const sync = new Error("Subscriber failed");
				const asyncFailure = new Error("Async subscriber failed");
				writer.subscribe(() => {
					throw sync;
				});
				writer.subscribe(async () => {
					throw asyncFailure;
				});
				const seen: number[] = [];
				writer.subscribe((value) => seen.push(value.count));
				writer.write({ count: 9 });
				expect(seen).toEqual([9]);
				await writer.close();
				expect(faults).toEqual([sync, asyncFailure]);
				expect(await docs.read(handle)).toEqual({ count: 9 });
			} finally {
				await store.close();
			}
		});
		it("reports a failed automatic batch to every writer and lets the surviving draft retry", async () => {
			const { store, docs, conversation } = await setup();
			try {
				const create = (name: string) =>
					docs.create(defineDocument({ ...counter, name, history: "latest", forkPolicy: "initial" }), {
						conversationId: conversation.id,
					});
				const first = await create("first");
				const second = await create("second");
				const seen: unknown[] = [];
				const a = await openDeferredDocument(store, first, {
					withinMs: 5,
					onError(error) {
						seen.push(error);
						throw new Error("Broken reporter");
					},
				});
				const b = await openDeferredDocument(store, second, {
					withinMs: Infinity,
					onError(error) {
						seen.push(error);
					},
				});
				await docs.retire(first);
				a.write({ count: 2 });
				b.write({ count: 7 });
				try {
					await expect.poll(() => seen.length).toBe(2);
					expect(seen[0]).toBe(seen[1]);
					expect(await docs.read(second)).toEqual({ count: 0 });
				} finally {
					await expect(a.close()).rejects.toThrow(/expired/);
					await b.close();
				}
				expect(await docs.read(second)).toEqual({ count: 7 });
			} finally {
				await store.close();
			}
		});
		it("persists on the first deadline and reports expired handles", async () => {
			const { store, docs, conversation } = await setup();
			try {
				const handle = await docs.create(defineDocument({ ...counter, history: "latest", forkPolicy: "initial" }), {
					conversationId: conversation.id,
				});
				const errors: unknown[] = [];
				const draft = await openDeferredDocument(store, handle, {
					withinMs: 5,
					onError: (error) => errors.push(error),
				});
				draft.write({ count: 6 });
				await expect.poll(async () => (await docs.read(handle)).count).toBe(6);
				await docs.retire(handle);
				draft.write({ count: 7 });
				await expect.poll(() => errors.length).toBe(1);
				await expect(draft.close()).rejects.toThrow("expired");
			} finally {
				await store.close();
			}
		});
		it("isolates scopes and keyed seeds; concurrent first acquisition initializes once", async () => {
			const { store, docs, conversation } = await setup();
			try {
				let initialized = 0;
				const family = defineDocument({
					name: "family",
					scope: "conversation",
					keyed: true,
					schema: countSchema,
					initial: () => ({ count: ++initialized }),
				});
				const [a, b] = await Promise.all([
					docs.acquire(family, { conversationId: conversation.id, key: "one" }),
					docs.acquire(family, { conversationId: conversation.id, key: "one" }),
				]);
				expect(a.incarnation).toBe(b.incarnation);
				expect(await docs.read(a)).toEqual({ count: 1 });
				expect(initialized).toBe(1);
				const other = await docs.create(family, { conversationId: conversation.id, key: "two" }, { count: 9 });
				expect(await docs.read(other)).toEqual({ count: 9 });
				await expect(docs.create(family, { conversationId: conversation.id, key: "one" })).rejects.toThrow(
					"already exists",
				);
				const session = defineDocument({
					name: "settings",
					scope: "session",
					schema: countSchema,
					initial: () => ({ count: 4 }),
				});
				expect(await docs.open(session, { sessionId: "second" })).toBeUndefined();
				expect(await docs.read(await docs.acquire(session, { sessionId: "first" }))).toEqual({ count: 4 });
				expect(await docs.open(session, { sessionId: "second" })).toBeUndefined();
			} finally {
				await store.close();
			}
		});
		it("copies input and outputs, validates values, and expires retired incarnations", async () => {
			const { store, docs, conversation } = await setup();
			try {
				const input = { count: 3 };
				const handle = await docs.create(counter, { conversationId: conversation.id }, input);
				input.count = 90;
				const output = await docs.read(handle);
				output.count = 80;
				expect(await docs.read(handle)).toEqual({ count: 3 });
				await expect(docs.write(handle, { count: Number.NaN })).rejects.toThrow();
				expect(await docs.read(handle)).toEqual({ count: 3 });
				await docs.retire(handle);
				expect(await docs.open(counter, { conversationId: conversation.id })).toBeUndefined();
				const next = await docs.acquire(counter, { conversationId: conversation.id });
				expect(next.incarnation).toBe(handle.incarnation + 1);
				await expect(docs.read(handle)).rejects.toThrow("expired");
				await expect(docs.write(handle, { count: 99 })).rejects.toThrow("expired");
				expect(await docs.read(next)).toEqual({ count: 0 });
			} finally {
				await store.close();
			}
		});
		it("exposes migration on read but persists its schema version only on user write", async () => {
			const { store, docs, conversation } = await setup();
			try {
				const old = await docs.create(counter, { conversationId: conversation.id }, { count: 2 });
				const oldSnapshot = await docs.snapshot(old);
				const v2 = defineDocument({
					name: "counter",
					scope: "conversation",
					version: 2,
					schema: Type.Object({ count: Type.Integer(), label: Type.String() }),
					initial: () => ({ count: 0, label: "new" }),
					migrate: (value, fromVersion) => {
						expect(fromVersion).toBe(1);
						return { ...countSchemaValue(value), label: "migrated" };
					},
				});
				const current = await docs.acquire(v2, { conversationId: conversation.id });
				expect(await docs.read(current)).toEqual({ count: 2, label: "migrated" });
				expect(await docs.snapshot(current)).toMatchObject({ version: 1, value: { count: 2 } });
				await docs.update(current, (value) => ({ ...value, count: value.count + 1 }));
				expect(await docs.snapshot(current)).toMatchObject({ version: 2, value: { count: 3, label: "migrated" } });
				expect(await docs.readAt(current, oldSnapshot.sequence)).toMatchObject({ version: 1, value: { count: 2 } });
				await expect(docs.open(counter, { conversationId: conversation.id })).rejects.toThrow("newer schema");
				const broken = defineDocument({
					...v2,
					version: 3,
					migrate: () => {
						throw new Error("migration rejected");
					},
				});
				await expect(docs.open(broken, { conversationId: conversation.id })).rejects.toThrow("migration rejected");
				expect(await docs.snapshot(current)).toMatchObject({ version: 2, value: { count: 3, label: "migrated" } });
			} finally {
				await store.close();
			}
		});
		it("commits documents, entries, state and admission together, and rolls all back", async () => {
			const { store, docs, conversation } = await setup();
			try {
				await expect(
					store.transaction(async ({ store: tx, documents }) => {
						await documents.create(counter, { conversationId: conversation.id }, { count: 8 });
						await tx.putState(conversation.id, "application", 8);
						await tx.admitSubmission(
							conversation.id,
							{ type: "write", requestId: "retry", entry: { kind: "notice" } },
							{ now: 1, runIdFactory: () => "unused" },
						);
						throw new Error("rollback");
					}),
				).rejects.toThrow("rollback");
				expect(await docs.open(counter, { conversationId: conversation.id })).toBeUndefined();
				expect(await store.getState(conversation.id, "application")).toBeUndefined();
				expect((await store.scanEntries({ conversationId: conversation.id }, 10)).items).toEqual([]);
				const entry = await store.transaction(async ({ store: tx, documents }) => {
					const handle = await documents.create(counter, { conversationId: conversation.id }, { count: 9 });
					const [created] = await tx.appendEntries(conversation.id, [{ kind: "notice" }]);
					await documents.write(handle, { count: 10 });
					return expectPresent(created);
				});
				expect(entry.id).toBe(1);
				const handle = await docs.open(counter, { conversationId: conversation.id });
				expect(await docs.readAt(expectPresent(handle), entry.seq)).toMatchObject({ value: { count: 10 } });
			} finally {
				await store.close();
			}
		});
		it("forks keyed history, current and initial families without changing either branch", async () => {
			const { store, docs, conversation } = await setup();
			try {
				const family = defineDocument({ ...counter, name: "family", keyed: true });
				const current = defineDocument({ ...counter, name: "current", forkPolicy: "current" });
				const initial = defineDocument({ ...counter, name: "initial", forkPolicy: "initial" });
				const a = await docs.create(family, { conversationId: conversation.id, key: "a" }, { count: 1 });
				const b = await docs.create(current, { conversationId: conversation.id }, { count: 1 });
				await docs.create(initial, { conversationId: conversation.id }, { count: 9 });
				const [entry] = await store.appendEntries(conversation.id, [{ kind: "notice" }]);
				await docs.write(a, { count: 2 });
				await docs.write(b, { count: 3 });
				assertPresent(entry);
				const child = await store.forkConversation(conversation.id, entry.id);
				expect(
					await docs.read(expectPresent(await docs.open(family, { conversationId: child.id, key: "a" }))),
				).toEqual({
					count: 1,
				});
				expect(await docs.read(expectPresent(await docs.open(current, { conversationId: child.id })))).toEqual({
					count: 3,
				});
				expect(await docs.open(initial, { conversationId: child.id })).toBeUndefined();
				expect(await docs.read(await docs.acquire(initial, { conversationId: child.id }))).toEqual({ count: 0 });
				expect(await docs.read(a)).toEqual({ count: 2 });
				await docs.retire(a);
				const historical = await store.forkConversation(conversation.id, entry.id);
				expect(
					await docs.read(expectPresent(await docs.open(family, { conversationId: historical.id, key: "a" }))),
				).toEqual({
					count: 1,
				});
			} finally {
				await store.close();
			}
		});
		it("rejects task documents without a native live owner", async () => {
			const { store, docs } = await setup();
			try {
				const task = defineDocument({
					name: "progress",
					scope: "task",
					schema: countSchema,
					initial: () => ({ count: 0 }),
				});
				await expect(docs.acquire(task, { runId: "nonexistent" })).rejects.toThrow("owner is not live");
			} finally {
				await store.close();
			}
		});
		it("copies stored versions without a registered definition", async () => {
			const { store, docs, conversation } = await setup();
			try {
				const source = await docs.create(counter, { conversationId: conversation.id }, { count: 7 });
				const target = { scope: { kind: "session" as const, sessionId: "backup" }, name: "archived", key: "" };
				await docs.copy(source.identity, target);
				await docs.write(source, { count: 8 });
				expect(await store.documents.snapshot(target)).toMatchObject({
					version: 1,
					value: { count: 7 },
					history: "rewindable",
				});
				await expect(docs.copy(source.identity, target)).rejects.toThrow("already exists");
			} finally {
				await store.close();
			}
		});
	});
}

function countSchemaValue(value: unknown): { count: number } {
	if (value !== null && typeof value === "object" && "count" in value && typeof value.count === "number")
		return { count: value.count };
	throw new Error("Invalid previous document");
}

describe("memory application transaction lifetime", () => {
	it("queues owner writes and revokes escaped transaction handles", async () => {
		const store = new MemoryConversationStore();
		const conversation = await store.createConversation();
		const entered = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		let escaped: MemoryConversationStore | undefined;
		const transaction = store.transaction(async ({ store: tx, documents }) => {
			if (tx instanceof MemoryConversationStore) escaped = tx;
			await documents.create(counter, { conversationId: conversation.id }, { count: 1 });
			entered.resolve();
			await release.promise;
			await tx.putState(conversation.id, "state", 1);
		});
		await entered.promise;
		const write = store.putState(conversation.id, "state", 2);
		expect(await store.getState(conversation.id, "state")).toBeUndefined();
		release.resolve();
		await transaction;
		await write;
		expect(await store.getState(conversation.id, "state")).toBe(2);
		await expect(expectPresent(escaped).getState(conversation.id, "state")).rejects.toThrow("no longer active");
	});
	it("restores application state when an enlisted apply fails", async () => {
		const store = new MemoryConversationStore();
		const conversation = await store.createConversation();
		await expect(
			store.transaction(async ({ documents, scope }) => {
				await documents.create(counter, { conversationId: conversation.id });
				useApplicationTransactionScope(scope).stage(() => {
					throw new Error("apply failed");
				});
			}),
		).rejects.toThrow("apply failed");
		expect(await createDocuments(store).open(counter, { conversationId: conversation.id })).toBeUndefined();
	});
});

it("only acknowledges the transaction attempt the store actually committed", async () => {
	const store = new MemoryConversationStore();
	const transaction = store.transaction.bind(store);
	const retry = Error("retry after rollback");
	let interrupted = false;
	try {
		const docs = createDocuments(store);
		const addr = { conversationId: (await store.createConversation()).id };
		const handle = await docs.create(defineDocument({ ...counter, history: "latest", forkPolicy: "initial" }), addr);
		store.transaction = async (work) => {
			if (!interrupted) {
				interrupted = true;
				await transaction(async (tx) => {
					await work(tx);
					throw retry;
				}).catch((error) => {
					if (error !== retry) throw error;
				});
				await transaction(async (tx) => tx.store.putState(addr.conversationId, "other", { version: 1 }));
			}
			return transaction(work);
		};
		const writer = await openDeferredDocument(store, handle, { withinMs: Infinity });
		writer.write({ count: 1 });
		await writer.flush();
		expect(await docs.readLive(handle)).toEqual({ pending: false, value: { count: 1 } });
		writer.write({ count: 2 });
		await writer.close();
		expect(await docs.read(handle)).toEqual({ count: 2 });
	} finally {
		await store.close();
	}
});
