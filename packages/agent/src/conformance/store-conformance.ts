import assert from "node:assert/strict";
import { ContextCache, readContext } from "../agents/model-context.ts";
import { CompactionEntry, ResetEntry, UserEntry } from "../conversations/entries.ts";
import { ConversationBusy, EntryNotVisible } from "../errors.ts";
import type { ConversationStore } from "../store/conversation-store.ts";

export interface StoreConformanceRunner {
	readonly describe: (name: string, suite: () => void) => unknown;
	readonly it: (name: string, test: () => Promise<void>) => unknown;
}

export function registerStoreConformance(
	runner: StoreConformanceRunner,
	name: string,
	withStore: (use: (store: ConversationStore) => Promise<void>) => Promise<void>,
): void {
	runner.describe(name, () => {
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
				assert.deepEqual(
					view.messages.map((m) => (m.role === "user" ? m.content : "")),
					["compacted summary", "keep"],
				);

				await store.appendEntries(conv.id, [
					{ kind: UserEntry.kind, model: [{ role: "user", content: "after", timestamp: 6 }] },
				]);
				const extended = await readContext(store, conv.id, { cache });
				assert.deepEqual(
					extended.messages.map((m) => (m.role === "user" ? m.content : "")),
					["compacted summary", "keep", "after"],
				);
				assert.ok(e1.id < e2.id);
			});
		});

		runner.it("keeps storage identities distinct across Unicode and rejects ambiguous keys", async () => {
			await withStore(async (store) => {
				const { id } = await store.createConversation();
				const options = { now: 1, runIdFactory: () => "unexpected-run" };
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
				const options = { now: 1, runIdFactory: () => "unexpected-run" };
				const write = { type: "write", entry: { kind: "note" }, requestId } as const;
				const first = await store.admitSubmission(id, write, options);
				const retry = await store.admitSubmission(id, { ...write, entry: { kind: "other" } }, options);
				assert.equal(retry.submission.id, first.submission.id);
				assert.equal(retry.duplicate, true);
				assert.equal(retry.submission.draft.type, "write");
				if (store.admitSubmissionWithState) {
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
					if (first.action !== "start_run") throw new Error("expected start_run");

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

		runner.it("buffers signals with duplicate detection and first-write-wins memos", async () => {
			await withStore(async (store) => {
				assert.deepEqual(await store.putMemo("k1", { ok: true }, { ifAbsent: true }), { ok: true });
				assert.deepEqual(await store.putMemo("k1", { ok: false }, { ifAbsent: true }), { ok: true });
				assert.deepEqual(await store.getMemo("k1"), { ok: true });

				assert.equal(await store.saveSignal("run-1", "approve", "call-1", { allow: true }), "delivered");
				assert.equal(await store.saveSignal("run-1", "approve", "call-1", { allow: false }), "duplicate");

				const woke = await store.consumeSignal("run-1", [
					{ signal: "other", key: "x" },
					{ signal: "approve", key: "call-1" },
				]);
				assert.deepEqual(woke, { kind: "signal", signal: "approve", key: "call-1", value: { allow: true } });
				assert.equal(await store.consumeSignal("run-1", [{ signal: "approve", key: "call-1" }]), undefined);
			});
		});
	});
}
