import { openState, type SnapshotSource } from "@tome/spine/state";
import { withCancel, BACKGROUND_CONTEXT } from "@tome/spine/context";
import { openObservedSqliteDatabase } from "@tome/spine/sqlite";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { expect, it, vi } from "vitest";

it("shares one immutable committed view between renderers and detaches them independently", async () => {
	const db = await openObservedSqliteDatabase(await openNodeSqliteDatabase(":memory:"));
	try {
		await db.exec("CREATE TABLE notes (title TEXT)");
		const source = db.source((sql) => sql.all<{ title: string }>("SELECT title FROM notes ORDER BY rowid"));
		const read = vi.spyOn(source, "read");
		const issue = vi.fn();
		const state = await openState(source, { onListenerError: issue });
		const { getSnapshot, subscribe } = state;
		try {
			const initial = getSnapshot();
			expect(initial).toBe(getSnapshot());
			const render = vi.fn(() => getSnapshot().value);
			const dispose = subscribe(render);
			subscribe(() => {
				throw new Error("View failed");
			});
			const second = subscribe(render);
			await db.transaction(async (tx) => {
				await tx.run("INSERT INTO notes VALUES ('first')");
				await tx.run("INSERT INTO notes VALUES ('second')");
			});
			await expect.poll(() => render.mock.calls.length).toBe(2);
			expect(render.mock.results[0]?.value).toEqual([{ title: "first" }, { title: "second" }]);
			expect(issue).toHaveBeenCalledWith(expect.objectContaining({ message: "View failed" }));
			expect(Object.isFrozen(getSnapshot().value[0])).toBe(true);
			expect(initial.value).toEqual([]);
			expect(read).toHaveBeenCalledTimes(2);
			dispose();
			dispose();
			await db.run("DELETE FROM notes");
			await expect.poll(() => render.mock.calls.length).toBe(3);
			second();
			await db.run("INSERT INTO notes VALUES ('third')");
			await expect.poll(() => getSnapshot().value).toEqual([{ title: "third" }]);
			expect(render).toHaveBeenCalledTimes(3);
		} finally {
			await state.close();
		}
		expect(await state.closed).toEqual({ kind: "stopped" });
		expect(() => subscribe(vi.fn())).toThrow("closed");
	} finally {
		await db.close();
	}
});

it("reports read failure and cancellation, keeping the last successful view", async () => {
	let refresh = () => {};
	const detach = vi.fn();
	const source: SnapshotSource<number> = {
		async read() {
			return { cursor: { source: "local", revision: 3 }, retainedFrom: 2, value: 5 };
		},
		subscribe(invalidate) {
			refresh = invalidate;
			return detach;
		},
	};
	const state = await openState(source, { after: { source: "local", revision: 1 } });
	const invalidate = refresh;
	expect(state.getSnapshot().continuity).toBe("reset");
	const { context, cancel } = withCancel(BACKGROUND_CONTEXT);
	const second = await openState(source, {}, context);
	cancel();
	expect(await second.closed).toEqual({ kind: "aborted" });
	const failure = new Error("storage offline");
	source.read = async () => {
		throw failure;
	};
	invalidate();
	expect(await state.closed).toEqual({ kind: "failed", error: failure });
	expect(state.getSnapshot().value).toBe(5);
	expect(detach).toHaveBeenCalledTimes(2);
});

it("keeps the last delivered cursor when a source updates its cursor in place", async () => {
	const cursor = { source: "local", revision: 0 };
	let invalidate = () => {};
	const state = await openState({
		read: async () => ({ cursor, retainedFrom: 0, value: cursor.revision }),
		subscribe(listener) {
			invalidate = listener;
			return () => {};
		},
	});
	try {
		const initial = state.getSnapshot();
		for (const revision of [1, 2]) {
			cursor.revision = revision;
			invalidate();
			await expect.poll(() => state.getSnapshot().value).toBe(revision);
		}
		expect(initial.cursor.revision).toBe(0);
	} finally {
		await state.close();
	}
});

it("keeps the initial position failure visible during startup", async () => {
	const reason = new Error("Storage unavailable");
	const release = vi.fn();
	await expect(
		openState({
			read: async () => ({ cursor: { source: "db", revision: 1 }, retainedFrom: 0, value: "value" }),
			position: async () => {
				throw reason;
			},
			subscribe: () => release,
		}),
	).rejects.toBe(reason);
	expect(release).toHaveBeenCalledOnce();
});
