import { conversationId, type EntryRecord } from "@tome/agent";
import { expect, it, onTestFinished } from "vitest";
import { openNodeSqliteDatabase } from "@tome/kit/sqlite/node";
import {
	openConversationTranscript,
	type ConversationTranscript,
	type TranscriptTurn,
	exportConversationStore,
	serializeStoreArchive,
	openConversationHistory,
	MemoryConversationStore,
	SqliteConversationStore,
} from "@tome/agent/store";
async function copy(replica: string) {
	const db = await openNodeSqliteDatabase(":memory:");
	const store = await SqliteConversationStore.open(db);
	const history = await openConversationHistory(db, {
		replica,
		session: "owner/only-this-chat",
		authorize: async () => true,
	});
	onTestFinished(async () => {
		await store.close();
		await db.close();
	});
	return { store, history };
}
it("moves an idle chat between offline stores, retains two diverging transcripts, and restores an explicit winner once", async () => {
	const pc = await copy("desktop");
	const phone = await copy("mobile");
	const target = await pc.store.createConversation();
	const privateChat = await pc.store.createConversation({ metadata: { title: "secret" } });
	await pc.store.appendEntries(privateChat.id, [{ kind: "private-note", data: { text: "sensitive" } }]);
	await pc.store.appendEntries(target.id, [{ kind: "message", data: { text: "start" } }]);
	await pc.store.putState(target.id, "ui.settings", { size: 6 });
	const first = await pc.history.save(pc.store, target.id, { expected: null, id: "root" });
	expect(await pc.history.save(pc.store, target.id, { expected: null, id: "root" })).toEqual(first);
	expect(JSON.stringify(await pc.history.bundle())).not.toContain("sensitive");
	await phone.history.synchronize(pc.history.exchange);
	const local = await phone.history.restore(phone.store, first.id);
	expect(await phone.store.getState(local, "ui.settings")).toEqual({ size: 6 });
	await phone.store.appendEntries(local, [{ kind: "message", data: { text: "phone edit" } }]);
	await pc.store.appendEntries(target.id, [{ kind: "message", data: { text: "computer edit" } }]);
	const phoneHead = await phone.history.save(phone.store, local, { expected: first.id });
	const pcHead = await pc.history.save(pc.store, target.id, { expected: first.id });
	const conflict = await pc.history.synchronize(phone.history.exchange);
	expect(conflict.kind).toBe("conflict");
	const chosen = await pc.history.resolve({ expected: [pcHead.id, phoneHead.id], keep: phoneHead.id });
	await phone.history.synchronize(pc.history.exchange);
	const other = new MemoryConversationStore();
	onTestFinished(() => other.close());
	const selected = await phone.history.restore(other, chosen.id);
	expect(await phone.history.restore(other, chosen.id)).toBe(selected);
	expect((await other.listConversations(10)).items.length).toBe(1);
	const entries = await other.scanEntries({ conversationId: selected, order: "ascending" }, 10);
	expect(entries.items.map((row) => row.data)).toEqual([{ text: "start" }, { text: "phone edit" }]);
	expect(await other.getActiveRun(selected)).toBeUndefined();
	const alt = await phone.history.restore(other, pcHead.id);
	expect(alt).not.toEqual(selected);
	expect((await other.scanEntries({ conversationId: alt, order: "ascending" }, 10)).items.at(-1)?.data).toEqual({
		text: "computer edit",
	});
});

it("rejects unknown, tampered and unrelated archives before importing a history", async () => {
	const pc = await copy("desktop");
	const phone = await copy("phone");
	const target = await pc.store.createConversation();
	await pc.store.appendEntries(target.id, [{ kind: "note", data: { text: "before" } }]);
	const first = await pc.history.save(pc.store, target.id, { expected: null });
	const bundle = await pc.history.bundle();
	await pc.store.createConversation();
	const extra = serializeStoreArchive(await exportConversationStore(pc.store));
	for (const value of [
		{ ...first.value, archive: extra },
		{ ...first.value, archive: first.value.archive.replace("before", "forged") },
		{ ...first.value, conversationId: 999 },
		{ ...first.value, archive: "not an archive" },
	]) {
		await expect(phone.history.exchange({ ...bundle, commits: [{ ...first, value }] })).rejects.toThrow();
		expect(await phone.history.read()).toEqual({ kind: "empty" });
	}
	await expect(phone.history.restore(phone.store, first.id)).rejects.toThrow();
});

it("does not archive work in progress or proceed without a transaction", async () => {
	const { store, history } = await copy("desktop");
	const { id } = await store.createConversation();
	const other = new MemoryConversationStore();
	onTestFinished(() => other.close());
	await expect(history.save(other, id, { expected: null })).rejects.toThrow(/Missing conversation/);
	await store.admitSubmission(id, { type: "input", content: "in progress" }, { now: 1, runIdFactory: () => "live" });
	await expect(history.save(store, id, { expected: null })).rejects.toThrow(/idle/);
	expect(await history.read()).toEqual({ kind: "empty" });
	await store.clearActiveRun(id, "live");
	const saved = await history.save(store, id, { expected: null });
	Object.defineProperty(other, "transaction", { value: undefined });
	await expect(history.restore(other, saved.id)).rejects.toThrow(/transactional/);
	await expect(history.save(other, id, { expected: null })).rejects.toThrow(/transactional/);
	expect((await other.listConversations(5)).items).toEqual([]);
});

it.each(["created", "conv"])("rejects a %s restore record pointing to a missing conversation", async (stage) => {
	const { store, history } = await copy("source");
	const chat = await store.createConversation();
	const saved = await history.save(store, chat.id, { expected: null });
	const archive = await exportConversationStore(store);
	const other = new MemoryConversationStore();
	onTestFinished(() => other.close());
	await other.putMemo(`archive:${archive.checksum}:${stage}:${chat.id}`, { conversationId: 100, entryIds: [] });
	await expect(history.restore(other, saved.id)).rejects.toThrow("Missing restored conversation");
	expect((await other.listConversations()).items).toHaveLength(0);
});

const project = (entry: EntryRecord): TranscriptTurn[] =>
	entry.kind === "text" && typeof entry.data === "string"
		? [{ role: "user", content: entry.data, createdAt: new Date(entry.timestamp).toISOString() }]
		: [];

it("syncs only projected offline turns through a fork and follows a choice without losing the alternative", async () => {
	const left = await copy("left");
	const right = await copy("right");
	const initial = await left.store.createConversation();
	const [prefix] = await left.store.appendEntries(initial.id, [
		{ kind: "text", data: "shared" },
		{ kind: "text", data: "parent only" },
	]);
	if (!prefix) throw Error("Missing fork boundary");
	const child = await left.store.forkConversation(initial.id, prefix.id);
	const second = await right.store.createConversation();
	await left.store.appendEntries(child.id, [{ kind: "private", data: "private tool trace" }]);
	const run = <T>(rightSide: boolean, fn: (chat: ConversationTranscript) => Promise<T>) =>
		(rightSide ? right : left).store.transaction(async (tx) =>
			fn(
				await openConversationTranscript(tx, {
					session: "linked",
					replica: rightSide ? "right" : "left",
					selected: rightSide ? second.id : child.id,
					authorize: async () => true,
				}),
			),
		);
	const first = await run(false, (h) => h.capture({ applied: null, through: null }, project));
	const ids = await run(true, (h) => h.inventory());
	const start = await run(false, (h) => h.changes(ids));
	expect(JSON.stringify(start)).not.toMatch(/parent only|private tool trace/);
	await run(true, (h) => h.applyChanges(start));
	const head = await run(true, (h) => h.continuation(null));
	if (head.kind !== "ready") throw Error("No transcript");
	expect(head.turns.map((t) => t.content)).toEqual(["shared"]);
	await left.store.appendEntries(child.id, [{ kind: "text", data: "mine" }]);
	await right.store.appendEntries(second.id, [{ kind: "text", data: "theirs" }]);
	const mine = await run(false, (h) => h.capture(first, project));
	const theirs = await run(true, (h) => h.capture({ applied: head.id, through: null }, project));
	if (!mine.applied || !theirs.applied) throw Error("Missing revisions");
	const leftIds = await run(false, (h) => h.inventory());
	const rightIds = await run(true, (h) => h.inventory());
	const next = await run(false, (h) => h.changes(rightIds));
	expect(JSON.stringify(next)).not.toContain("shared");
	const other = await run(true, (h) => h.changes(leftIds));
	await run(false, (h) => h.applyChanges(other));
	await run(true, (h) => h.applyChanges(next));
	const conflict = await run(true, (h) => h.continuation(theirs.applied));
	expect(conflict.kind).toBe("conflict");
	const expected = [mine.applied, theirs.applied];
	const chosen = theirs.applied;
	const original = await run(false, (h) => h.versions());
	expect(original.every((item) => item.current)).toBe(true);
	for (const [ids, keep] of [
		[[chosen], chosen],
		[[chosen, "missing"], chosen],
		[expected, "missing"],
	] as const) {
		await expect(run(false, (h) => h.choose(ids, keep))).rejects.toThrow(/Review both/);
	}
	expect(await run(false, (h) => h.versions())).toEqual(original);
	await run(false, (h) => h.choose(expected, chosen));
	const choice = await run(false, (h) =>
		h.changes({ ...rightIds, ids: [...rightIds.ids, ...next.commits.map((c) => c.id)] }),
	);
	expect(JSON.stringify(choice)).not.toMatch(/shared|mine|theirs/);
	await run(true, (h) => h.applyChanges(choice));
	const merged = await run(false, (h) => h.continuation(mine.applied));
	if (merged.kind !== "ready") throw Error("Expected a choice");
	expect(merged.replace).toBe(true);
	expect(merged.turns.map((t) => t.content)).toEqual(["shared", "theirs"]);
	expect(await run(true, (h) => h.continuation(theirs.applied))).toMatchObject({
		id: merged.id,
		replace: false,
		turns: [],
	});
	await expect(run(false, (h) => h.choose(expected, chosen))).rejects.toThrow(/Review both/);
	const kept = await run(false, (h) => h.versions());
	expect(kept.map((v) => v.writer)).toEqual(["right", "left"]);
	expect(kept.map((v) => v.turns?.at(-1)?.content).sort()).toEqual(["mine", "theirs"]);
	const overview = await run(false, (h) => h.versions((_, current) => current));
	expect(overview.find((v) => !v.current)).not.toHaveProperty("turns");
	expect(overview.find((v) => v.current)?.turns?.at(-1)?.content).toBe("theirs");
	const earlier = await run(false, (h) => h.versions((id) => id === mine.applied));
	expect(earlier.map((v) => v.writer)).toEqual(["right", "left"]);
	expect(earlier.find((v) => !v.current)?.turns?.map((t) => t.content)).toEqual(["shared", "mine"]);
	expect(earlier.find((v) => v.current)).not.toHaveProperty("turns");
	await expect(
		run(false, (h) =>
			h.applyChanges({
				...choice,
				commits: choice.commits.map((c) => ({ ...c, id: "other", value: { kind: "choose", keep: "unrelated" } })),
			}),
		),
	).rejects.toThrow();
	await left.store.admitSubmission(
		child.id,
		{ type: "input", content: "wait" },
		{ now: 1, runIdFactory: () => "active" },
	);
	await expect(run(false, (h) => h.capture(mine, project))).rejects.toThrow(/idle/);
});

it("checks history permissions before projecting any entry into an offline revision", async () => {
	const { store } = await copy("local");
	const { id } = await store.createConversation();
	await store.appendEntries(id, [{ kind: "text", data: "do not project" }]);
	let projected = 0;
	for (const denied of ["read", "append"]) {
		await expect(
			store.transaction(async (tx) => {
				const chat = await openConversationTranscript(tx, {
					session: "blocked",
					replica: "local",
					selected: id,
					authorize: async (_, action) => action !== denied,
				});
				return chat.capture({ applied: null, through: null }, () => {
					projected++;
					return [];
				});
			}),
		).rejects.toThrow(/denied/);
	}
	expect(projected).toBe(0);
});

it("scans beyond a full page, applies a visible reset and advances past private entries only once", async () => {
	const { store } = await copy("laptop");
	const { id } = await store.createConversation();
	const opts = { session: "notes", replica: "laptop", selected: id, authorize: async () => true };
	const cursor = { applied: null, through: null };
	await expect(
		store.transaction((tx) => openConversationTranscript(tx, { ...opts, selected: conversationId(id + 1) })),
	).rejects.toThrow("Missing conversation");
	await store.transaction(async (tx) => {
		const chat = await openConversationTranscript(tx, opts);
		expect(await chat.capture(cursor, project)).toEqual(cursor);
		await expect(chat.capture({ ...cursor, through: 1 }, project)).rejects.toThrow(/no longer visible/);
		await tx.store.appendEntries(id, [
			...Array.from({ length: 500 }, () => ({ kind: "text", data: "replaced" })),
			{ kind: "text", head: "self", data: "new context" },
			{ kind: "text", data: "latest" },
		]);
		const saved = await chat.capture(cursor, project);
		expect((await chat.versions())[0]?.turns?.map((t) => t.content)).toEqual(["new context", "latest"]);
		await tx.store.appendEntries(id, [{ kind: "internal", data: "local only" }]);
		const skipped = await chat.capture(saved, project);
		expect(skipped.applied).toEqual(saved.applied);
		expect(skipped.through).toBe(await tx.store.latestEntryId(id));
		expect(await chat.capture(skipped, project)).toEqual(skipped);
		expect((await chat.inventory()).ids).toEqual([saved.applied]);
		await expect(chat.capture({ ...saved, through: 9999 }, project)).rejects.toThrow(/no longer visible/);
	});
});

it("keeps a projected context reset across separate captures and incremental delivery", async () => {
	const left = await copy("laptop");
	const right = await copy("desk");
	const local = await left.store.createConversation();
	const remote = await right.store.createConversation();
	const options = { session: "notes", authorize: async () => true };
	await left.store.transaction(async (tx) => {
		const source = await openConversationTranscript(tx, { ...options, replica: "laptop", selected: local.id });
		await tx.store.appendEntries(local.id, [{ kind: "text", data: "previous context" }]);
		const first = await source.capture({ applied: null, through: null }, project);
		await right.store.transaction(async (peer) => {
			const target = await openConversationTranscript(peer, { ...options, replica: "desk", selected: remote.id });
			await target.applyChanges(await source.changes(await target.inventory()));
			await tx.store.appendEntries(local.id, [
				{ kind: "text", data: "also replaced" },
				{ kind: "text", data: "new context", head: "self" },
			]);
			const second = await source.capture(first, project);
			await tx.store.appendEntries(local.id, [{ kind: "text", data: "latest" }]);
			const last = await source.capture(second, project);
			const delta = await source.changes(await target.inventory());
			expect(await target.applyChanges(delta)).toBe(2);
			expect(await target.applyChanges(delta)).toBe(0);
			const expected = [
				expect.objectContaining({ content: "new context" }),
				expect.objectContaining({ content: "latest" }),
			];
			expect(await target.continuation(first.applied)).toEqual({
				kind: "ready",
				id: last.applied,
				replace: true,
				turns: expected,
			});
			expect(await target.continuation(second.applied)).toEqual({
				kind: "ready",
				id: last.applied,
				replace: false,
				turns: [expected[1]],
			});
			expect((await target.versions())[0]?.turns).toEqual(expected);
			expect((await source.versions())[0]?.turns).toEqual(expected);
		});
	});
});

it("stops at a cycle in a damaged transcript instead of reading it forever", async () => {
	const { store } = await copy("desk");
	const { id } = await store.createConversation();
	await store.transaction(async (tx) => {
		const chat = await openConversationTranscript(tx, {
			selected: id,
			replica: "desk",
			session: "damaged",
			authorize: async () => true,
		});
		const start = await chat.inventory();
		await tx.store.appendEntries(id, [{ kind: "text", data: "first" }]);
		const first = await chat.capture({ applied: null, through: null }, project);
		await tx.store.appendEntries(id, [{ kind: "text", data: "second" }]);
		const second = await chat.capture(first, project);
		const [root] = (await chat.changes(start)).commits;
		const corrupt = JSON.stringify({ ...root, parents: [second.applied] });
		await tx.sql.run(
			"UPDATE tome_session_history SET body=?,octets=? WHERE session=? AND id=?",
			corrupt,
			Buffer.byteLength(corrupt),
			start.session,
			first.applied,
		);
		await expect(chat.continuation(null)).rejects.toThrow(/Cyclic/);
	});
});
