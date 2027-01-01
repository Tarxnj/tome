import assert from "node:assert/strict";
import type { Message } from "@tome/ai";
import { ContextCache, readContext } from "../agents/model-context.ts";
import { CompactionEntry, ResetEntry, UserEntry } from "../conversations/entries.ts";
import { ConversationBusy, EntryNotVisible } from "../errors.ts";
import type { ConversationReadStore, ConversationStore } from "../store/conversation-store.ts";

export interface StoreConformanceRunner {
	readonly describe: (name: string, suite: () => void) => unknown;
	readonly it: (name: string, test: () => Promise<void>) => unknown;
}

function userContent(message: Message) {
	assert.equal(message.role, "user");
	return message.content;
}

export function registerStoreConformance(
	runner: StoreConformanceRunner,
	name: string,
	withStore: (use: (store: ConversationStore) => Promise<void>) => Promise<void>,
): void {
	runner.describe(name, () => {
		runner.it("uses the memo key alone for a memoized state update", async () => {
			await withStore(async (store) => {
				if (!store.updateStateWithMemo) return;
				const { id } = await store.createConversation();
				const options = { forkPolicy: "asOf", idempotencyKey: "first" } as const;
				await store.putState(id, "draft", 1, options);
				const update = () =>
					store.updateStateWithMemo?.<number, string>(
						id,
						"draft",
						(value) => {
							assert.equal(value, 1);
							return value + 1;
						},
						{ scopeKey: "memo", value: "saved" },
						options,
					);
				assert.deepEqual(await update(), { value: 2, memo: "saved", created: true });
				assert.equal(await store.getState(id, "draft"), 2);
				assert.deepEqual(await update(), { value: 2, memo: "saved", created: false });
				assert.equal(await store.getState(id, "draft"), 2);
			});
		});
		runner.it("only the owner may close a store", async () => {
			await withStore(async (store) => {
				if (!store.transaction) return;
				const conversation = await store.transaction(async ({ store: bound }) => {
					await assert.rejects(() => bound.close(), /transaction/);
					return bound.createConversation();
				});
				assert.deepEqual(await store.getConversation(conversation.id), conversation);
			});
		});
		runner.it("freezes queued conversation, entry, state and memo requests at the call boundary", async () => {
			await withStore(async (store) => {
				const root = await store.createConversation();
				const [first] = await store.appendEntries(root.id, [{ kind: "notice" }]);
				assert.ok(first);
				const metadata = { label: "before" };
				const draft = { kind: "change", data: { author: "before" } };
				const key = { idempotencyKey: "first" };
				const forkOptions = { metadata, idempotencyKey: "branch" };
				const tag = { label: "before" };
				const barrier = store.transaction?.(async () => {});
				const create = store.createConversation({
					metadata,
					idempotencyKey: "root",
					initialState: [{ namespace: "initial", value: tag }],
				});
				const fork = store.forkConversation(root.id, first.id, forkOptions);
				const append = store.appendEntries(root.id, [draft], key);
				const state = store.putState(root.id, "meta", tag);
				const memo = store.putMemo("meta", tag);
				metadata.label = tag.label = draft.data.author = key.idempotencyKey = forkOptions.idempotencyKey = "after";
				const [created, child, entries, , stored] = await Promise.all([create, fork, append, state, memo, barrier]);
				const retry = await store.appendEntries(root.id, [{ kind: "duplicate" }], { idempotencyKey: "first" });
				const prior = store.supportsIdempotentConversationCreation
					? await store.createConversation({ idempotencyKey: "root" })
					: created;
				const branch = store.supportsIdempotentForks
					? await store.forkConversation(root.id, first.id, { idempotencyKey: "branch" })
					: child;
				assert.deepEqual(
					{
						created: created.metadata,
						initial: await store.getState(created.id, "initial"),
						fork: child.metadata,
						entry: entries[0]?.data,
						state: await store.getState(root.id, "meta"),
						memo: stored,
						saved: await store.getMemo("meta"),
						first: retry[0]?.id,
						root: prior.id,
						branch: branch.id,
					},
					{
						created: { label: "before" },
						initial: { label: "before" },
						fork: { label: "before" },
						entry: { author: "before" },
						state: { label: "before" },
						memo: { label: "before" },
						saved: { label: "before" },
						first: entries[0]?.id,
						root: created.id,
						branch: child.id,
					},
				);
			});
		});

		runner.it("uses the same append data and keys for validation, storage and retries", async () => {
			await withStore(async (store) => {
				const { id } = await store.createConversation();
				let attempts = 0;
				let values = 0;
				let receipts = 0;
				let accounts = 0;
				const saved = await store.appendEntries(
					id,
					[
						{
							kind: "note",
							get data() {
								return ++values;
							},
						},
					],
					{
						get idempotencyKey() {
							return `attempt-${++attempts}`;
						},
						memo: {
							get scopeKey() {
								return `receipt-${++receipts}`;
							},
							makeValue: () => "accepted",
						},
						get usage() {
							return {
								bucket: "tools" as const,
								key: `meter-${++accounts}`,
								usage: {
									input: 1,
									output: 0,
									cacheRead: 0,
									cacheWrite: 0,
									totalTokens: 1,
									cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
								},
							};
						},
					},
				);
				const retry = await store.appendEntries(id, [{ kind: "retry" }], { idempotencyKey: "attempt-1" });
				assert.deepEqual(retry, saved);
				assert.equal(saved[0]?.data, 1);
				assert.equal(await store.getMemo("receipt-1"), "accepted");
				assert.equal((await store.getUsage(id)).tools["meter-1"]?.totalTokens, 1);
			});
		});

		runner.it("rejects invalid entry data without leaving part of the batch behind", async () => {
			await withStore(async (store) => {
				const { id } = await store.createConversation();
				const invalid = { note: "original" };
				Reflect.set(invalid, "note", undefined);
				await assert.rejects(
					() => store.appendEntries(id, [{ kind: "first" }, { kind: "bad", data: invalid }]),
					TypeError,
				);
				assert.equal(await store.latestEntryId(id), undefined);
				await assert.rejects(() => store.appendEntries(id, [{ kind: "bad", timestamp: NaN }]), TypeError);
				const nested = { count: 1 };
				const [entry] = await store.appendEntries(id, [{ kind: "valid", data: { nested }, head: "self" }]);
				assert.ok(entry);
				nested.count++;
				assert.equal(entry.head, entry.id);
				assert.deepEqual(entry.data, { nested: { count: 1 } });
				assert.deepEqual(await store.getEntry(id, entry.id), entry);
			});
		});

		runner.it("rejects invalid usage without consuming retry keys or committing an entry", async () => {
			await withStore(async (store) => {
				const { id } = await store.createConversation();
				const usage = {
					input: 1,
					output: 0,
					cacheRead: 0,
					cacheWrite: 0,
					totalTokens: 1,
					cost: { input: 0.125, output: 0, cacheRead: 0, cacheWrite: 0, total: 0.125 },
				};
				const charge = (input: number) =>
					store.recordUsage(id, "tools", "search", { ...usage, input }, { idempotencyKey: "charge" });
				await assert.rejects(() => charge(-1));
				await charge(1);
				await charge(1);
				const large = { ...usage, cost: { ...usage.cost, total: Number.MAX_VALUE } };
				await store.recordUsage(id, "models", "writer", large);
				const append = (total: number) =>
					store.appendEntries(id, [{ kind: "answer" }], {
						idempotencyKey: "answer",
						usage: { bucket: "models", key: "writer", usage: { ...usage, cost: { ...usage.cost, total } } },
						memo: { scopeKey: "receipt", makeValue: () => true },
					});
				await assert.rejects(() => append(Number.MAX_VALUE));
				assert.equal(await store.latestEntryId(id), undefined);
				assert.equal(await store.getMemo("receipt"), undefined);
				assert.deepEqual(await store.getUsage(id), { tools: { search: usage }, models: { writer: large } });
				await append(0.125);
				assert.equal((await store.getUsage(id)).models.writer?.totalTokens, 2);
				assert.equal(await store.getMemo("receipt"), true);
			});
		});

		runner.it("creates conversations, appends entries idempotently, and scans in both orders", async () => {
			await withStore(async (store) => {
				const conv = await store.createConversation({ metadata: { tag: "alpha" }, now: 100 });
				assert.deepEqual(await store.getConversation(conv.id), conv);

				const first = await store.appendEntries(
					conv.id,
					[{ kind: UserEntry.kind, model: [{ role: "user", content: "one", timestamp: 101 }] }],
					{ idempotencyKey: "step-1", now: 101 },
				);
				const duplicate = await store.appendEntries(
					conv.id,
					[{ kind: UserEntry.kind, model: [{ role: "user", content: "one-again", timestamp: 102 }] }],
					{ idempotencyKey: "step-1", now: 102 },
				);
				assert.deepEqual(duplicate, first);

				const second = await store.appendEntries(
					conv.id,
					[{ kind: UserEntry.kind, model: [{ role: "user", content: "two", timestamp: 103 }] }],
					{ now: 103 },
				);
				assert.ok(first[0] && second[0]);
				assert.ok(second[0].id > first[0].id);

				const asc = await store.scanEntries({ conversationId: conv.id, order: "ascending" }, 10);
				assert.deepEqual(
					asc.items.map((e) => e.id),
					[first[0].id, second[0].id],
				);

				const descPage1 = await store.scanEntries({ conversationId: conv.id, order: "descending" }, 1);
				assert.deepEqual(
					descPage1.items.map((e) => e.id),
					[second[0].id],
				);
				assert.notEqual(descPage1.next, undefined);
				const descPage2 = await store.scanEntries(
					{ conversationId: conv.id, order: "descending" },
					1,
					descPage1.next,
				);
				assert.deepEqual(
					descPage2.items.map((e) => e.id),
					[first[0].id],
				);
				assert.equal(descPage2.next, undefined);
			});
		});

		runner.it("keeps the requested conversation, bounds and order when a scan query is reused", async () => {
			await withStore(async (store) => {
				const { id } = await store.createConversation();
				const other = await store.createConversation();
				const [a, b, c, d] = await store.appendEntries(
					id,
					["a", "b", "c", "d"].map((kind) => ({ kind })),
				);
				assert.ok(a && b && c && d);
				const scan = async (reader: ConversationReadStore) => {
					const query = { conversationId: id, minEntryId: b.id, maxEntryId: c.id, order: "descending" as const };
					const pending = reader.scanEntries(query, 4);
					Object.assign(query, {
						conversationId: other.id,
						minEntryId: a.id,
						maxEntryId: d.id,
						order: "ascending",
					});
					assert.deepEqual(
						(await pending).items.map((entry) => entry.kind),
						["c", "b"],
					);
				};
				await scan(store);
				await store.readTransaction?.(scan);
			});
		});

		runner.it("keeps the first state receipt when a write is retried as an update", async () => {
			await withStore(async (store) => {
				const { id } = await store.createConversation();
				const key = { idempotencyKey: "first-state" };
				await store.putState(id, "sample", { count: 1 }, key);
				await store.putState(id, "sample", { count: 2 });
				const previous = await store.updateState(
					id,
					"sample",
					() => {
						throw new Error("Repeated mutation");
					},
					key,
				);
				assert.deepEqual(previous, { count: 1 });
				assert.deepEqual(await store.getState(id, "sample"), { count: 2 });
			});
		});

		runner.it("rejects invalid fork policies without updating stored state", async () => {
			await withStore(async (store) => {
				const { id } = await store.createConversation();
				await store.putState(id, "sample", 1, { forkPolicy: "initial" });
				const options = { forkPolicy: "current" as const };
				Reflect.set(options, "forkPolicy", "other");
				await assert.rejects(() => store.putState(id, "sample", 2, options), /fork policy/i);
				assert.equal(await store.getState(id, "sample"), 1);
			});
		});
		runner.it("forks at an entry boundary and respects asOf, current, and initial state policies", async () => {
			await withStore(async (store) => {
				const parent = await store.createConversation({ now: 10 });
				await store.putState(parent.id, "agent", { model: "v1" }, { forkPolicy: "asOf" });
				await store.putState(parent.id, "prefs", { theme: "dark" }, { forkPolicy: "current" });
				await store.putState(parent.id, "ephemeral", { active: true }, { forkPolicy: "initial" });

				const [e1] = await store.appendEntries(parent.id, [
					{ kind: UserEntry.kind, model: [{ role: "user", content: "first", timestamp: 11 }] },
				]);
				await store.putState(parent.id, "agent", { model: "v2" }, { forkPolicy: "asOf" });
				await store.putState(parent.id, "prefs", { theme: "light" }, { forkPolicy: "current" });
				const [e2] = await store.appendEntries(parent.id, [
					{ kind: UserEntry.kind, model: [{ role: "user", content: "second", timestamp: 12 }] },
				]);

				assert.ok(e1 && e2);
				const fork = await store.forkConversation(parent.id, e1.id, { now: 20, idempotencyKey: "branch" });
				if (store.supportsIdempotentForks) {
					assert.equal((await store.forkConversation(parent.id, e1.id, { idempotencyKey: "branch" })).id, fork.id);
					await assert.rejects(
						() => store.forkConversation(parent.id, e2.id, { idempotencyKey: "branch" }),
						/different/,
					);
				}
				assert.notEqual(await store.getEntry(fork.id, e1.id), undefined);
				assert.equal(await store.getEntry(fork.id, e2.id), undefined);
				assert.deepEqual(await store.getState(fork.id, "agent"), { model: "v1" });
				assert.deepEqual(await store.getState(fork.id, "prefs"), { theme: "light" });
				assert.equal(await store.getState(fork.id, "ephemeral"), undefined);

				const [e3] = await store.appendEntries(fork.id, [
					{ kind: UserEntry.kind, model: [{ role: "user", content: "branched", timestamp: 21 }] },
				]);
				assert.ok(e3);
				const forkScan = await store.scanEntries({ conversationId: fork.id, order: "ascending" }, 10);
				assert.deepEqual(
					forkScan.items.map((e) => e.id),
					[e1.id, e3.id],
				);
				await assert.rejects(() => store.forkConversation(fork.id, e2.id), EntryNotVisible);
			});
		});

		runner.it("pages a nested fork in both directions without leaking later entries", async () => {
			await withStore(async (store) => {
				const { id } = await store.createConversation();
				const append = (conversationId: typeof id) =>
					store.appendEntries(conversationId, [{ kind: "first" }, { kind: "second" }]);
				const [a, b] = await append(id);
				assert.ok(a && b);
				const branch = await store.forkConversation(id, b.id);
				const [c, d] = await append(branch.id);
				const [hidden] = await append(id);
				assert.ok(c && d && hidden);
				const child = await store.forkConversation(branch.id, c.id);
				const [e, f] = await append(child.id);
				assert.ok(e && f);
				const visible = [a, b, c, e, f].map((entry) => entry.id);
				assert.equal(await store.getEntry(child.id, d.id), undefined);
				assert.equal(await store.getEntry(child.id, hidden.id), undefined);
				assert.equal(await store.latestEntryId(child.id), f.id);
				for (const order of ["ascending", "descending"] as const) {
					const query = { conversationId: child.id, order, minEntryId: b.id, maxEntryId: e.id };
					const first = await store.scanEntries(query, 2);
					const last = await store.scanEntries(query, 2, first.next);
					const expected = visible.slice(1, -1);
					if (order === "descending") expected.reverse();
					assert.deepEqual(
						first.items.map((entry) => entry.id),
						expected.slice(0, 2),
					);
					assert.deepEqual(
						last.items.map((entry) => entry.id),
						expected.slice(2),
					);
					assert.equal(last.next, undefined);
				}
				const rewind = await store.forkConversation(child.id, a.id);
				assert.deepEqual(
					(await store.scanEntries({ conversationId: rewind.id }, 10)).items.map((entry) => entry.id),
					[a.id],
				);
			});
		});

		runner.it("checks guarded summaries against only the edits visible through each fork", async () => {
			await withStore(async (store) => {
				const { id } = await store.createConversation();
				const [old, keep] = await store.appendEntries(id, [{ kind: "old" }, { kind: "keep" }]);
				assert.ok(old && keep);
				const [edit] = await store.appendEntries(id, [
					{ kind: "hide", edits: [{ target: old.id, action: "omit" }] },
				]);
				assert.ok(edit);
				const child = await store.forkConversation(id, edit.id);
				const nested = await store.forkConversation(child.id, edit.id);
				const rewind = await store.forkConversation(nested.id, keep.id);
				const entry = { kind: CompactionEntry.kind, head: keep.id };
				const guard = { expectedHead: null, summaryTail: keep.id };
				const appended = await store.appendEntries(child.id, [entry], guard);
				let runs = 0;
				const runIdFactory = () => `after-edit-${++runs}`;
				const admitted = await store.admitSubmission(
					nested.id,
					{ type: "write", entry, ...guard },
					{ now: 1, runIdFactory },
				);
				assert.deepEqual([appended.length, admitted.action], [0, "stale"]);
				assert.deepEqual(admitted.submission.settlement, { status: "unanswered", reason: "stale" });
				assert.equal(await store.latestEntryId(nested.id), edit.id);
				assert.equal((await store.appendEntries(rewind.id, [entry], guard)).length, 1);
				assert.equal((await store.appendEntries(nested.id, [entry], { summaryTail: edit.id })).length, 1);
				assert.equal((await store.appendEntries(child.id, [entry])).length, 1);
				assert.equal(runs, 0, "Rejecting a stale summary must not allocate a run.");
				const next = await store.admitSubmission(
					nested.id,
					{ type: "input", content: "Continue." },
					{ now: 2, runIdFactory },
				);
				assert.equal(next.action, "start_run");
				assert.equal(next.submission.runId, "after-edit-1");
			});
		});

		runner.it("applies head markers, ContextEdit omit/replace, and caches incremental context reads", async () => {
			await withStore(async (store) => {
				const conv = await store.createConversation({ now: 1 });
				const [e1, e2, e3] = await store.appendEntries(conv.id, [
					{ kind: UserEntry.kind, model: [{ role: "user", content: "old", timestamp: 2 }] },
					{ kind: UserEntry.kind, model: [{ role: "user", content: "keep", timestamp: 3 }] },
					{
						kind: CompactionEntry.kind,
						data: { reason: "manual" },
						model: [{ role: "user", content: "summary", timestamp: 4 }],
					},
				]);
				assert.ok(e1 && e2 && e3);
				const [compact] = await store.appendEntries(conv.id, [
					{
						kind: CompactionEntry.kind,
						head: e2.id,
						data: { reason: "threshold" },
						model: [{ role: "user", content: "compacted summary", timestamp: 5 }],
						edits: [{ target: e3.id, action: "omit" }],
					},
				]);
				const cache = new ContextCache();
				const view = await readContext(store, conv.id, { cache });
				assert.ok(compact);
				assert.equal(view.head?.id, compact.id);
				assert.deepEqual(view.messages.map(userContent), ["compacted summary", "keep"]);

				await store.appendEntries(conv.id, [
					{ kind: UserEntry.kind, model: [{ role: "user", content: "after", timestamp: 6 }] },
				]);
				const extended = await readContext(store, conv.id, { cache });
				assert.deepEqual(extended.messages.map(userContent), ["compacted summary", "keep", "after"]);
				await store.appendEntries(conv.id, [
					{
						kind: "edit",
						edits: [
							{
								target: e2.id,
								action: "replace",
								messages: [{ role: "user", content: "revised", timestamp: 7 }],
							},
						],
					},
				]);
				const revised = await readContext(store, conv.id, { cache });
				assert.deepEqual(revised.messages.map(userContent), ["compacted summary", "revised", "after"]);
				assert.ok(e1.id < e2.id);
			});
		});

		runner.it("keeps storage identities distinct across Unicode and rejects ambiguous keys", async () => {
			await withStore(async (store) => {
				const { id } = await store.createConversation();
				const options = { now: 1, runIdFactory: () => assert.fail("unexpected run allocation") };
				const save = (requestId: string) =>
					store.admitSubmission(id, { type: "write", requestId, entry: { kind: "note" } }, options);
				for (const key of ["", "a\0b", "\ud800", "\udc00"]) {
					await assert.rejects(() => save(key), TypeError);
					await assert.rejects(() => store.createConversation({ idempotencyKey: key }), TypeError);
					const retry = { idempotencyKey: key };
					await assert.rejects(() => store.appendEntries(id, [{ kind: "note" }], retry), TypeError);
					await assert.rejects(() => store.putState(id, "seen", 1, retry), TypeError);
					await assert.rejects(
						() => store.updateState(id, "seen", () => assert.fail("invalid retry"), retry),
						TypeError,
					);
					await assert.rejects(() => store.getMemo(key), TypeError);
					await assert.rejects(() => store.putMemo(key, 1), TypeError);
					await assert.rejects(
						() =>
							store.appendEntries(id, [{ kind: "note" }], {
								memo: { scopeKey: key, makeValue: () => assert.fail("invalid memo") },
							}),
						TypeError,
					);
					if (store.updateStateWithMemo) {
						const update = store.updateStateWithMemo.bind(store);
						await assert.rejects(
							() => update(id, "seen", () => assert.fail("invalid memo"), { scopeKey: key, value: 1 }),
							TypeError,
						);
					}
					const run = { ...retry, runId: "missing", now: 1 };
					await assert.rejects(
						() => store.drainBoundary(id, { ...run, at: "final", steeringMode: "all", followUpMode: "all" }),
						TypeError,
					);
					await assert.rejects(
						() => store.settleRun(id, { ...run, afterFailedRun: "drain", settlement: { status: "done" } }),
						TypeError,
					);
					await assert.rejects(
						() =>
							store.recordUsage(
								id,
								"models",
								"test",
								{
									input: 1,
									output: 0,
									cacheRead: 0,
									cacheWrite: 0,
									totalTokens: 1,
									cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
								},
								retry,
							),
						TypeError,
					);
				}
				assert.equal(await store.getState(id, "seen"), undefined);
				const keys = ["\ufffd", "📓", "e\u0301", "é"];
				for (const key of keys) assert.equal((await save(key)).duplicate, false);
				assert.equal((await store.scanEntries({ conversationId: id }, 10)).items.length, keys.length);
			});
		});

		runner.it("scopes request IDs to a conversation and rejects a change of submission type", async () => {
			await withStore(async (store) => {
				const { id } = await store.createConversation();
				const other = await store.createConversation();
				const requestId = "shared-key";
				const options = { now: 1, runIdFactory: () => assert.fail("unexpected run allocation") };
				const write = { type: "write", entry: { kind: "note" }, requestId } as const;
				const first = await store.admitSubmission(id, write, options);
				const retry = await store.admitSubmission(id, { ...write, entry: { kind: "other" } }, options);
				assert.equal(retry.submission.id, first.submission.id);
				assert.equal(retry.duplicate, true);
				assert.equal(retry.submission.draft.type, "write");
				if (store.supportsAtomicSubmissionState) {
					assert.ok(store.admitSubmissionWithState, "Atomic submission state requires an admission method");
					const submit = store.admitSubmissionWithState.bind(store);
					let calls = 0;
					await assert.rejects(
						() =>
							submit(id, { type: "continue", requestId }, options, async () => {
								calls++;
							}),
						TypeError,
					);
					assert.equal(calls, 0);
				}
				for (const draft of [
					{ type: "input", content: "new", requestId },
					{ type: "continue", requestId },
				] as const) {
					await assert.rejects(() => store.admitSubmission(id, draft, options), TypeError);
				}
				assert.equal((await store.scanEntries({ conversationId: id }, 10)).items.length, 1);
				assert.equal((await store.admitSubmission(other.id, write, options)).duplicate, false);
			});
		});

		runner.it(
			"admits submissions atomically with requestId dedupe, steer/followUp/reject, stale writes, and settlement handover",
			async () => {
				await withStore(async (store) => {
					const conv = await store.createConversation({ now: 1 });
					let counter = 0;
					const runIdFactory = () => `run-${++counter}`;

					const first = await store.admitSubmission(
						conv.id,
						{ type: "input", content: "hello", requestId: "req-1" },
						{ now: 10, runIdFactory },
					);
					assert.equal(first.action, "start_run");
					assert.equal(first.duplicate, false);

					const dup = await store.admitSubmission(
						conv.id,
						{ type: "input", content: "hello", requestId: "req-1" },
						{ now: 11, runIdFactory },
					);
					assert.equal(dup.duplicate, true);
					assert.equal(dup.submission.id, first.submission.id);

					await assert.rejects(
						() =>
							store.admitSubmission(
								conv.id,
								{ type: "input", content: "nope", whenBusy: "reject" },
								{ now: 12, runIdFactory },
							),
						ConversationBusy,
					);

					const steer = await store.admitSubmission(
						conv.id,
						{ type: "input", content: "interrupt!", whenBusy: "steer" },
						{ now: 13, runIdFactory },
					);
					assert.equal(steer.action, "queued");

					const followUp = await store.admitSubmission(
						conv.id,
						{ type: "input", content: "next please", whenBusy: "followUp" },
						{ now: 14, runIdFactory },
					);
					assert.equal(followUp.action, "queued");

					assert.ok(first.entry);
					const staleWrite = await store.admitSubmission(
						conv.id,
						{
							type: "write",
							expectedHead: first.entry.id,
							entry: { kind: ResetEntry.kind, head: "self" },
						},
						{ now: 15, runIdFactory },
					);
					assert.equal(staleWrite.action, "stale");

					const postTools = await store.drainBoundary(conv.id, {
						runId: first.runId,
						at: "postTools",
						steeringMode: "one-at-a-time",
						followUpMode: "one-at-a-time",
						now: 16,
						idempotencyKey: "drain-1",
					});
					assert.deepEqual(
						postTools.placed.map((s) => s.id),
						[steer.submission.id],
					);
					const postToolsReplay = await store.drainBoundary(conv.id, {
						runId: first.runId,
						at: "postTools",
						steeringMode: "one-at-a-time",
						followUpMode: "one-at-a-time",
						now: 16,
						idempotencyKey: "drain-1",
					});
					assert.deepEqual(postToolsReplay, postTools);

					const settled = await store.settleRun(conv.id, {
						runId: first.runId,
						settlement: { status: "done" },
						afterFailedRun: "drain",
						now: 20,
						idempotencyKey: "settle-1",
					});
					assert.deepEqual(
						settled.settled.map((s) => s.id),
						[first.submission.id, steer.submission.id],
					);
					assert.equal(settled.nextRun?.submission.id, followUp.submission.id);
					assert.equal((await store.getActiveRun(conv.id))?.runId, settled.nextRun.runId);
				});
			},
		);

		runner.it("refuses invalid timestamps before they can block the active run or claim a retry key", async () => {
			await withStore(async (store) => {
				const { id } = await store.createConversation();
				const options = { now: 10, runIdFactory: () => "active" };
				const first = await store.admitSubmission(id, { type: "input", content: "hello" }, options);
				assert.ok(first.action === "start_run" && first.entry);
				const entryId = first.entry.id;
				for (const timestamp of [1.5, Number.MAX_SAFE_INTEGER + 1, Number.MIN_SAFE_INTEGER - 1]) {
					const entry = { kind: "note", timestamp };
					for (const draft of [
						{ type: "write", entry, requestId: "note" },
						{ type: "input", entry, requestId: "steer", whenBusy: "steer" },
					] as const) {
						await assert.rejects(() => store.admitSubmission(id, draft, options), TypeError);
					}
					await assert.rejects(() => store.appendEntries(id, [entry]), TypeError);
					await assert.rejects(() => store.createConversation({ now: timestamp }), TypeError);
					await assert.rejects(() => store.forkConversation(id, entryId, { now: timestamp }), TypeError);
					await assert.rejects(
						() => store.admitSubmission(id, { type: "continue" }, { ...options, now: timestamp }),
						TypeError,
					);
				}
				const valid = await store.admitSubmission(
					id,
					{ type: "write", entry: { kind: "note", timestamp: -1 }, requestId: "note" },
					options,
				);
				assert.equal(valid.duplicate, false);
				assert.equal(valid.action, "queued");
				const done = await store.settleRun(id, {
					runId: first.runId,
					settlement: { status: "done" },
					afterFailedRun: "drain",
					now: 20,
					idempotencyKey: "finish",
				});
				assert.equal(done.appendedEntries?.[0]?.timestamp, -1);
				assert.equal(await store.getActiveRun(id), undefined);
			});
		});

		runner.it("drains a queued reset before steering into the next context", async () => {
			await withStore(async (store) => {
				const { id } = await store.createConversation();
				const admit = { now: 1, runIdFactory: () => "before-reset" };
				const first = await store.admitSubmission(id, { type: "input", content: "old" }, admit);
				assert.equal(first.action, "start_run");
				const reset = await store.admitSubmission(
					id,
					{
						type: "write",
						entry: {
							kind: ResetEntry.kind,
							head: "self",
							model: [{ role: "user", content: "fresh", timestamp: 2 }],
						},
					},
					admit,
				);
				const steer = await store.admitSubmission(id, { type: "input", content: "new", whenBusy: "steer" }, admit);
				const options = {
					runId: first.runId,
					at: "postTools",
					steeringMode: "all",
					followUpMode: "all",
					now: 2,
				} as const;
				const page = await store.drainBoundary(id, { ...options, idempotencyKey: "reset" });
				assert.equal(page.reset, true);
				assert.deepEqual(
					page.placed.map((record) => record.id),
					[reset.submission.id],
				);
				assert.deepEqual(await store.drainBoundary(id, { ...options, idempotencyKey: "reset" }), page);
				const next = await store.drainBoundary(id, { ...options, idempotencyKey: "steer" });
				assert.deepEqual(
					next.placed.map((record) => record.id),
					[steer.submission.id],
				);
				assert.equal(next.reset, false);
			});
		});
		runner.it("chains input after a reset even if failures would keep or withdraw the queue", async () => {
			await withStore(async (store) => {
				for (const afterFailedRun of ["keep", "withdraw"] as const) {
					const { id } = await store.createConversation();
					const admit = { now: 1, runIdFactory: () => `before-${afterFailedRun}` };
					const turn = await store.admitSubmission(id, { type: "input", content: "before" }, admit);
					assert.equal(turn.action, "start_run");
					const next = await store.admitSubmission(
						id,
						{ type: "input", content: "after", whenBusy: "followUp" },
						admit,
					);
					const options = {
						runId: turn.runId,
						settlement: { status: "unanswered", reason: "reset" },
						afterFailedRun,
						now: 2,
						idempotencyKey: "reset-settlement",
					} as const;
					const result = await store.settleRun(id, options);
					assert.equal(result.nextRun?.submission.id, next.submission.id);
					assert.equal((await store.getActiveRun(id))?.runId, result.nextRun.runId);
					assert.deepEqual(await store.settleRun(id, options), result);
				}
			});
		});
		runner.it("buffers signals with duplicate detection and first-write-wins memos", async () => {
			await withStore(async (store) => {
				assert.deepEqual(await store.putMemo("k1", { ok: true }, { ifAbsent: true }), { ok: true });
				assert.deepEqual(await store.putMemo("k1", { ok: false }, { ifAbsent: true }), { ok: true });
				assert.deepEqual(await store.getMemo("k1"), { ok: true });

				assert.equal(await store.saveSignal("run-1", "approve", "call-1", { allow: true }), "delivered");
				assert.equal(await store.saveSignal("run-1", "approve", "call-1", { allow: false }), "duplicate");

				const waiting = [
					{ signal: "other", key: "x" },
					{ signal: "approve", key: "call-1" },
				];
				const reader = { consumerKey: "original" };
				const woke = await store.consumeSignal("run-1", waiting, reader);
				assert.deepEqual(woke, { kind: "signal", signal: "approve", key: "call-1", value: { allow: true } });
				assert.equal(await store.consumeSignal("run-1", waiting), undefined);
				assert.equal(await store.consumeSignal("run-1", waiting, { consumerKey: "other" }), undefined);
				assert.deepEqual(await store.consumeSignal("run-1", waiting, reader), woke);
				assert.equal(await store.saveSignal("run-1", "other", "x", 3), "delivered");
				assert.deepEqual(await store.consumeSignal("run-1", waiting, reader), woke);
				assert.deepEqual(await store.consumeSignal("run-1", waiting, { consumerKey: "other" }), {
					kind: "signal",
					signal: "other",
					key: "x",
					value: 3,
				});
			});
		});
	});
}
