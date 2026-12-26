import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createModels, fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { describe, expect, it } from "vitest";
import {
	CompactionEntry,
	createRuntime,
	entryId,
	type ConversationId,
	type EntryDraft,
	type EntryId,
} from "../src/index.ts";
import { openNodeSqliteStore } from "@tome/agent/store/sqlite/node";
import { stores } from "./fixtures/conversation-stores.ts";

function user(kind: string, content: string): EntryDraft {
	return { kind, model: [{ role: "user", content, timestamp: 1 }] };
}

for (const factory of stores) {
	describe(`public context-head writes (${factory.name})`, () => {
		it("settles a backward write as stale after reset without changing raw or current history", async () => {
			const runtime = createRuntime({ models: createModels(), store: await factory.open(), ownsStore: true });
			try {
				const conv = await runtime.createConversation();
				await (await conv.submit({ type: "write", entry: user("host.old", "OLD") })).wait();
				const old = (await conv.entries({ order: "ascending" })).items[0];
				if (!old) throw new Error("Missing original entry");
				await conv.reset("RESET");
				const before = await conv.entries({ order: "ascending" });
				const write = await conv.submit({
					type: "write",
					requestId: "backward",
					entry: { ...user("host.backward", "BACKWARD"), head: old.id },
				});
				expect((await write.wait()).settlement).toEqual({ status: "unanswered", reason: "stale" });
				expect((await conv.entries({ order: "ascending" })).items).toEqual(before.items);
				expect(
					(await conv.context()).messages
						.filter((message) => message.role === "user")
						.map((message) => message.content),
				).toEqual(["RESET"]);
				expect(
					(await conv.context({ at: old.id })).messages
						.filter((message) => message.role === "user")
						.map((message) => message.content),
				).toEqual(["OLD"]);
				const duplicate = await conv.submit({
					type: "write",
					requestId: "backward",
					entry: { ...user("host.backward", "BACKWARD"), head: old.id },
				});
				expect(duplicate.id).toBe(write.id);
				expect((await duplicate.wait()).settlement).toEqual({ status: "unanswered", reason: "stale" });
			} finally {
				await runtime.close();
			}
		});

		it("compares head targets to the kept ID while preserving expectedHead compare-and-set", async () => {
			const store = await factory.open();
			const runtime = createRuntime({ models: createModels(), store, ownsStore: true });
			try {
				const conv = await runtime.createConversation();
				await (await conv.submit({ type: "write", entry: user("host.old", "OLD") })).wait();
				await (await conv.submit({ type: "write", entry: user("host.keep", "KEPT") })).wait();
				const [old, keep] = (await conv.entries({ order: "ascending" })).items;
				if (!old || !keep) throw new Error("Missing input entries");
				await (
					await conv.submit({ type: "write", entry: { ...user("host.cut", "SUMMARY"), head: keep.id } })
				).wait();
				const marker = await store.findLatestHeadMarker(conv.id);
				if (!marker) throw new Error("Missing head marker");
				expect(marker.id).toBeGreaterThan(keep.id);
				const equal = await conv.submit({
					type: "write",
					expectedHead: marker.id,
					entry: { ...user("host.equal", "EQUAL"), head: keep.id },
				});
				expect((await equal.wait()).status).toBe("done");
				const current = await store.findLatestHeadMarker(conv.id);
				if (!current) throw new Error("Missing current head marker");
				const backward = await conv.submit({
					type: "write",
					expectedHead: current.id,
					entry: { ...user("host.backward", "BACKWARD"), head: old.id },
				});
				expect((await backward.wait()).settlement).toEqual({ status: "unanswered", reason: "stale" });
				const wrongCas = await conv.submit({
					type: "write",
					expectedHead: keep.id,
					entry: { ...user("host.wrong-cas", "WRONG"), head: keep.id },
				});
				expect((await wrongCas.wait()).settlement).toEqual({ status: "unanswered", reason: "stale" });
				expect(
					(await conv.context()).messages
						.filter((message) => message.role === "user")
						.map((message) => message.content),
				).toEqual(["EQUAL", "KEPT"]);
				const fork = await conv.fork(old.id);
				const historical = await fork.submit({
					type: "write",
					entry: { ...user("host.fork", "FORK"), head: old.id },
				});
				expect((await historical.wait()).status).toBe("done");
			} finally {
				await runtime.close();
			}
		});

		it("checks a blocking summary against edits to its previous marker within the selected branch", async () => {
			const store = await factory.open();
			try {
				const root = await store.createConversation();
				const [old, keep] = await store.appendEntries(root.id, [user("old", "OLD"), user("keep", "KEEP")]);
				if (!old || !keep) throw new Error("Missing history");
				const [marker] = await store.appendEntries(root.id, [{ ...user("summary", "EARLIER"), head: old.id }]);
				if (!marker) throw new Error("Missing marker");
				const child = await store.forkConversation(root.id, marker.id);
				const guard = { expectedHead: marker.id, summaryTail: marker.id };
				const summary = { ...user(CompactionEntry.kind, "NEXT"), head: keep.id };
				await store.appendEntries(root.id, [{ kind: "hide", edits: [{ target: marker.id, action: "omit" }] }]);
				await store.appendEntries(child.id, [{ kind: "hide", edits: [{ target: keep.id, action: "omit" }] }]);
				expect(await store.appendEntries(root.id, [summary], guard)).toEqual([]);
				expect(await store.appendEntries(child.id, [summary], guard)).toHaveLength(1);
			} finally {
				await store.close();
			}
		});

		it("keeps forward, self and unknown forward targets supported", async () => {
			const runtime = createRuntime({ models: createModels(), store: await factory.open(), ownsStore: true });
			try {
				const conv = await runtime.createConversation();
				await (await conv.submit({ type: "write", entry: user("host.old", "OLD") })).wait();
				await conv.reset("RESET");
				const kept = await conv.submit({ type: "write", entry: user("host.new", "NEW") });
				const keptResult = await kept.wait();
				if (keptResult.settlement.status !== "done" || keptResult.settlement.entryId === undefined)
					throw new Error("Missing kept entry");
				const forward = await conv.submit({
					type: "write",
					entry: { ...user("host.forward", "FORWARD"), head: keptResult.settlement.entryId },
				});
				expect((await forward.wait()).status).toBe("done");
				expect(
					(await conv.context()).messages
						.filter((message) => message.role === "user")
						.map((message) => message.content),
				).toEqual(["FORWARD", "NEW"]);
				const unknown = await conv.submit({
					type: "write",
					entry: { ...user("host.unknown", "UNKNOWN"), head: entryId(999_999) },
				});
				expect((await unknown.wait()).status).toBe("done");
				const self = await conv.submit({ type: "write", entry: { ...user("host.self", "SELF"), head: "self" } });
				expect((await self.wait()).status).toBe("done");
				expect(
					(await conv.context()).messages
						.filter((message) => message.role === "user")
						.map((message) => message.content),
				).toEqual(["SELF"]);
			} finally {
				await runtime.close();
			}
		});

		it("defers a busy backward write until placement, including a matching expectedHead", async () => {
			const entered = Promise.withResolvers<void>();
			const release = Promise.withResolvers<void>();
			const provider = fauxProvider();
			provider.setResponses([
				async () => {
					entered.resolve();
					await release.promise;
					return fauxAssistantMessage("answer");
				},
			]);
			const models = createModels();
			models.setProvider(provider.provider);
			const model = provider.getModel();
			const store = await factory.open();
			const runtime = createRuntime({ models, store, ownsStore: true });
			try {
				const conv = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id } },
				});
				await (await conv.submit({ type: "write", entry: user("host.old", "OLD") })).wait();
				const old = (await conv.entries({ order: "ascending" })).items[0];
				if (!old) throw new Error("Missing old entry");
				await conv.reset("RESET");
				const marker = await store.findLatestHeadMarker(conv.id);
				if (!marker) throw new Error("Missing reset marker");
				const input = await conv.submit({ type: "input", content: "RUN" });
				await entered.promise;
				const backward = await conv.submit({
					type: "write",
					expectedHead: marker.id,
					entry: { ...user("host.backward", "BACKWARD"), head: old.id },
				});
				expect((await backward.status()).status).toBe("queued");
				release.resolve();
				expect((await input.wait()).status).toBe("done");
				expect((await backward.wait()).settlement).toEqual({ status: "unanswered", reason: "stale" });
				await conv.waitForIdle();
				expect(
					(await conv.context()).messages
						.filter((message) => message.role === "user")
						.map((message) => message.content),
				).toEqual(["RESET", "RUN"]);
			} finally {
				release.resolve();
				await runtime.close();
			}
		});

		for (const placement of ["continue", "new-input", "postTools", "final", "continuation", "handover"] as const) {
			it(`checks deferred writes against earlier edits and head changes during ${placement}`, async () => {
				const store = await factory.open();
				try {
					const conv = await store.createConversation();
					const [old, keep] = await store.appendEntries(conv.id, [
						user("host.old", "OLD"),
						user("host.keep", "KEPT"),
					]);
					if (!old || !keep) throw new Error("Missing initial entries");
					const active = await store.admitSubmission(
						conv.id,
						{ type: "input", content: "RUN" },
						{ now: 1, runIdFactory: () => "active" },
					);
					if (active.action !== "start_run") throw new Error("Input did not start a run");
					const opts = { now: 2, runIdFactory: () => "unused" };
					await store.admitSubmission(
						conv.id,
						{ type: "write", entry: { kind: "hide", edits: [{ target: old.id, action: "omit" }] } },
						opts,
					);
					const summary = await store.admitSubmission(
						conv.id,
						{
							type: "write",
							expectedHead: null,
							summaryTail: active.entry?.id ?? keep.id,
							entry: { ...user(CompactionEntry.kind, "OBSOLETE"), head: keep.id },
						},
						opts,
					);
					expect(summary.action).toBe("queued");
					const cut = await store.admitSubmission(
						conv.id,
						{ type: "write", entry: { ...user("host.cut", "SUMMARY"), head: keep.id } },
						{ now: 2, runIdFactory: () => "unused" },
					);
					const backward = await store.admitSubmission(
						conv.id,
						{ type: "write", entry: { ...user("host.backward", "BACKWARD"), head: old.id } },
						{ now: 3, runIdFactory: () => "unused" },
					);
					expect(backward.submission.status).toBe("queued");
					if (placement === "continue" || placement === "new-input") {
						await store.clearActiveRun(conv.id, active.runId);
						await store.admitSubmission(
							conv.id,
							placement === "continue" ? { type: "continue" } : { type: "input", content: "NEW INPUT" },
							{ now: 4, runIdFactory: () => "recovered" },
						);
					} else if (placement === "postTools" || placement === "final") {
						await store.drainBoundary(conv.id, {
							runId: active.runId,
							at: placement,
							steeringMode: "all",
							followUpMode: "all",
							now: 4,
						});
					} else {
						const settled = await store.settleRun(conv.id, {
							runId: active.runId,
							settlement: { status: "done" },
							afterFailedRun: "keep",
							now: 4,
							...(placement === "continuation"
								? { continuation: "AUTO" }
								: { steeringMode: "all", followUpMode: "all" }),
						});
						if (placement === "continuation") expect(settled.continued).toBe(true);
					}
					expect((await store.getSubmission(summary.submission.id))?.settlement).toEqual({
						status: "unanswered",
						reason: "stale",
					});
					expect((await store.getSubmission(cut.submission.id))?.status).toBe("done");
					expect((await store.getSubmission(backward.submission.id))?.settlement).toEqual({
						status: "unanswered",
						reason: "stale",
					});
					expect((await store.findLatestHeadMarker(conv.id))?.head).toBe(keep.id);
					expect(
						(await store.scanEntries({ conversationId: conv.id }, 100)).items.some(
							(entry) => entry.kind === "host.backward",
						),
					).toBe(false);
				} finally {
					await store.close();
				}
			});
		}
	});
}

it("reopens legacy SQLite head rows without rewriting their current or historical context", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tome-legacy-head-"));
	const path = join(directory, "session.sqlite");
	const firstStore = await openNodeSqliteStore(path);
	const first = createRuntime({ models: createModels(), store: firstStore, ownsStore: true });
	let saved: { id: ConversationId; oldId: EntryId; resetId: EntryId };
	try {
		const conv = await first.createConversation();
		await (await conv.submit({ type: "write", entry: user("host.old", "OLD") })).wait();
		const old = (await conv.entries({ order: "ascending" })).items[0];
		if (!old) throw new Error("Missing old entry");
		await conv.reset("RESET");
		const reset = await firstStore.findLatestHeadMarker(conv.id);
		if (!reset) throw new Error("Missing reset entry");
		await firstStore.appendEntries(conv.id, [{ ...user("host.legacy", "LEGACY"), head: old.id }]);
		saved = { id: conv.id, oldId: old.id, resetId: reset.id };
	} finally {
		await first.close();
	}
	const second = createRuntime({ models: createModels(), store: await openNodeSqliteStore(path), ownsStore: true });
	try {
		const conv = await second.openConversation(saved.id);
		if (!conv) throw new Error("Missing reopened conversation");
		expect(
			(await conv.context()).messages.filter((message) => message.role === "user").map((message) => message.content),
		).toEqual(["LEGACY", "OLD"]);
		expect(
			(await conv.context({ at: saved.resetId })).messages
				.filter((message) => message.role === "user")
				.map((message) => message.content),
		).toEqual(["RESET"]);
		const equal = await conv.submit({ type: "write", entry: { ...user("host.equal", "EQUAL"), head: saved.oldId } });
		expect((await equal.wait()).status).toBe("done");
	} finally {
		await second.close();
		await rm(directory, { recursive: true, force: true });
	}
});
