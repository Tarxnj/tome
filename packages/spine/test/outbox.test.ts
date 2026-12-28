import { setImmediate as nextTurn } from "node:timers/promises";
import { Type } from "typebox";
import { expect, it, vi } from "vitest";
import { openOutbox } from "@tome/spine/offline";
import { openObservedSqliteDatabase, openDocuments } from "@tome/spine/sqlite";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";

function storage() {
	const items = new Map<string, string>();
	return {
		get length() {
			return items.size;
		},
		key: (i: number) => [...items.keys()][i] ?? null,
		getItem: (key: string) => items.get(key) ?? null,
		setItem: (key: string, value: string) => {
			items.set(key, value);
		},
		removeItem: (key: string) => {
			items.delete(key);
		},
	};
}
const schema = Type.Object({ title: Type.String(), body: Type.String() }, { additionalProperties: false });
const original = { title: "Plan", body: "draft" };
it("merges independent offline writes, keeps conflicting edits and restarts between delivery and acknowledgement", async () => {
	const db = await openObservedSqliteDatabase(await openNodeSqliteDatabase(":memory:"));
	try {
		const docs = await openDocuments(db, "user", schema);
		const write = async (key: string, revision: number, value: typeof original) =>
			docs.commit([{ kind: "set", key, expected: revision, value }]);
		const read = async (key: string) => {
			const d = await docs.read(key);
			if (!d.present) throw new Error("Missing");
			return { value: d.value, revision: d.revision, audience: "user" };
		};
		await write("plan", 0, original);
		const one = storage(),
			two = storage();
		const queue = (s: ReturnType<typeof storage>) => openOutbox(schema, "user", s);
		const a = queue(one),
			b = queue(two);
		const base = await read("plan");
		a.stage("plan", base, { ...original, body: "complete" });
		b.stage("plan", base, { ...original, title: "Trip" });
		expect(queue(one).pending()).toHaveLength(1);
		expect(openOutbox(schema, "someone else", one).pending()).toEqual([]);
		await expect(
			queue(one).flush({
				read,
				async write(key, expected, value, audience) {
					expect(audience).toBe("user");
					await write(key, expected, value);
					throw new Error("Lost reply");
				},
			}),
		).rejects.toThrow("Lost reply");
		expect(queue(one).pending()).toHaveLength(1);
		await queue(one).flush({ read, write });
		await b.flush({ read, write });
		expect(await docs.read("plan")).toEqual({
			present: true,
			revision: 3,
			value: { title: "Trip", body: "complete" },
		});
		const edit = a.stage("plan", base, { ...original, title: "Vacation" });
		expect(await a.flush({ read, write })).toEqual([{ id: edit, reason: "conflict" }]);
		expect(a.pending()[0]?.value.title).toBe("Vacation");
		a.discard(edit);
		expect(one.length).toBe(0);
	} finally {
		await db.close();
	}
});

it("blocks changed audiences and invalid drafts and never replays an ambiguous delete", async () => {
	const s = storage();
	const q = openOutbox(Type.Union([Type.String(), Type.Null()]), "private", s);
	const base = { value: null, revision: 1, audience: "alice" };
	const id = q.stage("x", base, "text");
	let current = { ...base, audience: "team" };
	const read = async () => current;
	let writes = 0;
	const write = async () => {
		writes++;
		throw new Error("Disconnected");
	};
	expect(await q.flush({ read, write })).toEqual([{ id, reason: "audience" }]);
	current = base;
	await expect(q.flush({ read, write })).rejects.toThrow();
	current = { ...base, revision: 3 };
	expect(await q.flush({ read, write })).toEqual([{ id, reason: "uncertain" }]);
	expect(writes).toBe(1);
	const key = s.key(0) ?? "";
	s.setItem(key, "{}");
	expect(() => q.pending()).toThrow();
	q.discard(id);
	expect(q.pending()).toEqual([]);
});

it("refuses a stored draft whose value no longer matches the binding", () => {
	const store = storage();
	const q = openOutbox(Type.String(), "a", store);
	q.stage("a", { value: "", revision: 1, audience: "user" }, "next");
	expect(() => openOutbox(Type.Integer(), "a", store).pending()).toThrow("Invalid offline value.");
});

it("keeps a draft for review if an older server version already has the edited value", async () => {
	const q = openOutbox(Type.String(), "private", storage());
	const base = { revision: 5, value: "current", audience: "owner" };
	const id = q.stage("plan", base, "earlier");
	const conflicts = await q.flush({
		read: async () => ({ ...base, revision: 2, value: "earlier" }),
		async write() {
			throw new Error("Unexpected write");
		},
	});
	expect(conflicts).toEqual([{ id, reason: "conflict" }]);
	expect(q.pending()).toHaveLength(1);
});

it("uses the browser lock to merge field additions and removals from two copies", async () => {
	const doc = Type.Record(Type.String(), Type.String());
	const store = storage();
	expect(() => openOutbox(doc, " ", store)).toThrow(/scope/);
	const queue = openOutbox(doc, "owner", store);
	const base = { revision: 1, audience: "owner", value: { remove: "old", title: "same" } };
	queue.stage("task", base, { title: "same", local: "new" });
	const write = vi.fn(async () => {});
	const lock = vi.fn(async (_key: string, run: () => Promise<unknown>) => run());
	vi.stubGlobal("window", { navigator: { locks: { request: lock } } });
	try {
		const read = async () => ({ ...base, revision: 2, value: { remove: "old", added: "independent" } });
		expect(await queue.flush({ read, write })).toEqual([]);
		expect(lock).toHaveBeenCalledOnce();
		expect(write).toHaveBeenCalledWith("task", 2, { local: "new", added: "independent" }, "owner");
		expect(queue.pending()).toEqual([]);
	} finally {
		vi.unstubAllGlobals();
	}
});

it("keeps edits after a malformed remote read and skips edits discarded or replaced in another tab", async () => {
	const store = storage();
	const queue = openOutbox(Type.String(), "user", store);
	const base = { value: "first", revision: 1, audience: "owner" };
	const id = queue.stage("file", base, "draft");
	const write = vi.fn(async () => {});
	await expect(queue.flush({ read: async () => ({ ...base, revision: -1 }), write })).rejects.toThrow(
		"Invalid remote version",
	);
	const record = store.key(0);
	if (!record) throw new Error("Expected a pending edit");
	const replace = async () => {
		const old = store.getItem(record);
		if (!old) throw new Error("Missing edit");
		store.setItem(record, old.replace("draft", "newer"));
		return base;
	};
	expect(await queue.flush({ read: replace, write })).toEqual([]);
	expect(queue.pending()).toMatchObject([{ id, value: "newer" }]);
	expect(
		await queue.flush({
			read: async () => {
				queue.discard(id);
				return base;
			},
			write,
		}),
	).toEqual([]);
	expect(write).not.toHaveBeenCalled();
});

it("delivers drafts staged between overlapping flush requests exactly once", async () => {
	const q = openOutbox(Type.String(), "private", storage());
	const base = { revision: 1, value: "first", audience: "owner" };
	const entered = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const writes: string[] = [];
	const target = {
		async read() {
			entered.resolve();
			await release.promise;
			return base;
		},
		async write(key: string) {
			writes.push(key);
		},
	};
	q.stage("one", base, "left");
	const first = q.flush(target);
	await entered.promise;
	q.stage("two", base, "right");
	const second = q.flush(target);
	release.resolve();
	await Promise.all([first, second]);
	expect(writes).toEqual(["one", "two"]);
	expect(q.pending()).toEqual([]);
});

it.each(["fulfilled", "rejected"])("shares a %s write between outboxes opened on the same draft", async (outcome) => {
	const saved = storage();
	const queue = () => openOutbox(Type.String(), "active", saved);
	const original = { value: "before", revision: 1, audience: "owner" };
	queue().stage("task", original, "after");
	const writing = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	let delivered = 0;
	const target = {
		read: async () => original,
		async write() {
			delivered++;
			writing.resolve();
			await release.promise;
			if (outcome === "rejected") throw new Error("offline");
		},
	};
	const first = queue().flush(target);
	await writing.promise;
	const second = queue().flush(target);
	await nextTurn();
	release.resolve();
	const attempts = await Promise.allSettled([first, second]);
	expect(attempts.map((attempt) => attempt.status)).toEqual([outcome, outcome]);
	expect(delivered).toBe(1);
	expect(queue().pending()).toHaveLength(outcome === "rejected" ? 1 : 0);
});

it("keeps a draft replaced during delivery when the older write succeeds", async () => {
	const store = storage();
	const queue = openOutbox(Type.String(), "owner", store);
	const base = { revision: 1, value: "original", audience: "owner" };
	const id = queue.stage("note", base, "draft");
	const key = store.key(0);
	const record = key && store.getItem(key);
	if (!key || !record) throw new Error("Missing draft");
	await queue.flush({
		read: async () => base,
		async write() {
			store.setItem(key, record.replace("draft", "newer"));
		},
	});
	expect(queue.pending()).toMatchObject([{ id, value: "newer" }]);
});

it("queues a flush started by a read while retrying an interrupted delivery", async () => {
	const store = storage();
	const queue = openOutbox(Type.String(), "owner", store);
	const base = { revision: 1, value: "original", audience: "owner" };
	queue.stage("note", base, "draft");
	await expect(
		queue.flush({
			read: async () => base,
			async write() {
				throw new Error("offline");
			},
		}),
	).rejects.toThrow("offline");
	const write = vi.fn(async () => {});
	let other: Promise<unknown> | undefined;
	await queue.flush({
		async read() {
			other = queue.flush({ read: async () => base, write });
			return base;
		},
		write,
	});
	await other;
	expect(write).toHaveBeenCalledOnce();
	expect(queue.pending()).toEqual([]);
});

it("skips edits another tab acknowledges between enumeration and reading", () => {
	const s = storage();
	const q = openOutbox(Type.String(), "drafts", s);
	q.stage("x", { value: "a", revision: 1, audience: "alice" }, "b");
	const read = s.getItem;
	s.getItem = (key) => {
		s.removeItem(key);
		return read(key);
	};
	expect(q.pending()).toEqual([]);
	expect(s.length).toBe(0);
});
