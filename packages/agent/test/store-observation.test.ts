import { mkdtemp, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { watchSnapshots } from "@tome/core/observation";
import { BACKGROUND_CONTEXT } from "@tome/core/context";
import { openNodeSqliteStore } from "../src/store/sqlite/node.ts";
import type { NodeSqliteDatabaseOptions } from "@tome/core/sqlite/node";

async function until(check: () => boolean): Promise<void> {
	for (let n = 0; n < 1000; n++) {
		if (check()) return;
		await new Promise((resolve) => setTimeout(resolve, 2));
	}
	throw new Error("Store observer did not converge");
}

const conflicts: readonly NodeSqliteDatabaseOptions[] = [
	{ mode: "read-only", readOnly: false },
	{ mode: "read-write", readOnly: true },
];
test.each(conflicts)("store access contradictions reject before opening: %j", async (options) => {
	const directory = await mkdtemp(join(tmpdir(), "tome-store-access-"));
	try {
		await expect(openNodeSqliteStore(join(directory, "missing.sqlite"), options)).rejects.toThrow("Conflicting");
		expect(await readdir(directory)).toEqual([]);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("store readOnly alias inherits native read access without creating missing state", async () => {
	const directory = await mkdtemp(join(tmpdir(), "tome-store-reader-"));
	const path = join(directory, "state.sqlite");
	try {
		await expect(openNodeSqliteStore(path, { readOnly: true })).rejects.toThrow();
		expect(await readdir(directory)).toEqual([]);
		const writer = await openNodeSqliteStore(path);
		const conversation = await writer.createConversation();
		await writer.putState(conversation.id, "saved", 1);
		await writer.close();
		const reader = await openNodeSqliteStore(path, { readOnly: true });
		try {
			expect(await reader.getState(conversation.id, "saved")).toBe(1);
			await expect(reader.putState(conversation.id, "saved", 2)).rejects.toThrow("read-only");
		} finally {
			await reader.close();
		}
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test("ordinary store APIs publish coherent snapshots to a read-only store on another connection", async () => {
	const dir = await mkdtemp(join(tmpdir(), "tome-store-observation-"));
	const path = join(dir, "state.sqlite");
	const writer = await openNodeSqliteStore(path);
	const conversation = await writer.createConversation();
	const reader = await openNodeSqliteStore(path, { mode: "read-only" });
	const source = reader.observationSource(async (store) => ({
		entries: (await store.scanEntries({ conversationId: conversation.id, order: "ascending" }, 100)).items,
		state: await store.getState(conversation.id, "note"),
	}));
	const watch = await watchSnapshots(source, { pollIntervalMs: 5 });
	try {
		const frames = [watch.value];
		watch.start(async (call) => {
			if (call.kind === "value") frames.push(call.value);
		});
		await writer.transaction(async ({ store }) => {
			await store.appendEntries(conversation.id, [{ kind: "approved" }]);
			await store.putState(conversation.id, "note", { text: "approved" });
		});
		await until(() => frames.at(-1)?.value.entries.length === 1);
		expect(frames.at(-1)?.value.state).toEqual({ text: "approved" });
		const before = frames.at(-1)?.cursor;
		await expect(
			writer.transaction(async ({ store }) => {
				await store.appendEntries(conversation.id, [{ kind: "refused" }]);
				await store.putState(conversation.id, "note", { text: "refused" });
				throw new Error("rollback");
			}),
		).rejects.toThrow("rollback");
		expect((await source.read(BACKGROUND_CONTEXT)).cursor).toEqual(before);
		await expect(reader.putState(conversation.id, "note", { text: "forbidden" })).rejects.toThrow();
		expect(await writer.getState(conversation.id, "note")).toEqual({ text: "approved" });
	} finally {
		await watch.stop();
		await reader.close();
		await writer.close();
		await rm(dir, { recursive: true, force: true });
	}
});
