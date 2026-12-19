import { collect, checkReleased } from "./garbage-collection.mjs";
import { createRuntime, UserEntry, SqliteConversationStore } from "@tome/agent";
import { createModels } from "@tome/ai";
import { SqliteDurableEngine } from "@tome/engine-sqlite";
import { openNodeSqliteDatabase } from "@tome/core/sqlite/node";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as tick, setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
const dir = await mkdtemp(join(tmpdir(), "readers-"));
const path = join(dir, "store.sqlite");
const persistent = process.argv[2] === "sqlite";
const db = persistent ? await openNodeSqliteDatabase(path) : undefined;

const rt = createRuntime({
	models: createModels(),
	...(db && {
		store: await SqliteConversationStore.open(db),
		engine: await SqliteDurableEngine.open(db, { ownsDb: false }),
		ownsStore: false,
		ownsEngine: true,
	}),
});
const chat = await rt.createConversation();
async function wave(n, sequence) {
	const start = performance.now();
	const watches = await Promise.all(
		Array.from({ length: n }, () => chat.watchView({ namespaces: ["status"], pollIntervalMs: 0 })),
	);
	let stopped = false,
		late = 0;
	const ack = new Map();
	try {
		for (const [index, watch] of watches.entries()) {
			watch.start((event) => {
				if (stopped) late++;
				if (event.kind === "value" && event.value.state.status?.sequence === sequence && !ack.has(index))
					ack.set(index, performance.now());
			});
		}
		const attached = performance.now();
		const active = await collect();
		const update = performance.now();
		await chat.putState("status", { sequence });
		const signal = AbortSignal.timeout(20000);
		while (ack.size < n) await delay(5, undefined, { signal });
		const latencies = [...ack.values()].map((time) => time - update).sort((a, b) => a - b);
		const p95 = latencies[Math.ceil(n * 0.95) - 1];
		await Promise.all(watches.map((w) => w.stop()));
		stopped = true;
		await chat.putState("status", { sequence: -sequence });
		await tick();
		await tick();
		assert.equal(late, 0);
		return {
			n,
			received: ack.size,
			late,
			p95Ms: Math.round(p95),
			attachMs: Math.round(attached - start),
			active,
			refs: watches.map((w) => new WeakRef(w)),
		};
	} finally {
		if (!stopped) await Promise.allSettled(watches.map((w) => w.stop()));
	}
}
try {
	await rt.store.appendEntries(
		chat.id,
		Array.from({ length: 50 }, (_, n) => ({
			kind: UserEntry.kind,
			timestamp: n + 1,
			data: { displayText: `entry ${n}${"x".repeat(1024)}` },
		})),
	);
	await wave(50, 1);
	const base = await collect();
	for (let i = 0; i < 5; i++) {
		const { active, refs, ...record } = await wave(persistent ? 1000 : 200, i + 2);
		const end = await collect();
		checkReleased(refs);
		console.log(
			JSON.stringify({
				persistent,
				wave: i + 1,
				...record,
				activeDeltaKiB: Math.round((active.heapUsed - base.heapUsed) / 1024),
				stoppedDeltaKiB: Math.round((end.heapUsed - base.heapUsed) / 1024),
				rssMiB: Math.round(end.rss / 1048576),
			}),
		);
	}
	assert.ok(await chat.snapshot());
} finally {
	await rt.close();
	await db?.close();
	await rm(dir, { recursive: true, force: true });
}
