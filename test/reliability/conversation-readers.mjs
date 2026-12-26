import { collect, checkReleased } from "./garbage-collection.mjs";
import { createRuntime, UserEntry, SqliteConversationStore } from "@tome/agent";
import { createModels, fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { createApplicationTransactionScope, useApplicationTransactionScope } from "@tome/core/engine";
import { SqliteDurableEngine } from "@tome/engine-sqlite";
import { openState } from "@tome/spine/state";
import { openObservedSqliteDatabase } from "@tome/spine/sqlite";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as tick, setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
const dir = await mkdtemp(join(tmpdir(), "readers-"));
const path = join(dir, "store.sqlite");
const persistent = process.argv[2] === "sqlite";
const db = persistent ? await openNodeSqliteDatabase(path) : undefined;

const models = createModels();
const rt = createRuntime({
	models,
	...(db && {
		store: await SqliteConversationStore.open(db),
		engine: await SqliteDurableEngine.open(db, { ownsDb: false }),
		ownsStore: false,
		ownsEngine: true,
	}),
});
const chat = await rt.createConversation();
async function retireReaders() {
	const observed = await openObservedSqliteDatabase(await openNodeSqliteDatabase(":memory:"));
	const state = await openState(observed.source((sql) => sql.get("SELECT 1 AS n")));
	const observer = { advance() {}, end() {} };
	const view = await chat.observeView(observer);
	const render = () => {};
	const handles = [state.subscribe(render), observed.subscribeChanges(render), view.detach];
	const refs = [observed, state.getSnapshot(), render, observer].map((value) => new WeakRef(value));
	if (!persistent) for (const stop of handles) stop();
	await state.close();
	await observed.close();
	return { handles, refs };
}

function retireTransaction(action) {
	const owner = {};
	const pending = {};
	const transaction = createApplicationTransactionScope({ kind: "memory", owner });
	const hooks = useApplicationTransactionScope(transaction.scope);
	hooks.stage(() => Object.freeze(pending));
	if (action === "rollback") transaction.rollback();
	else {
		transaction.validate();
		transaction.apply();
		transaction.commit();
	}
	return { token: transaction.scope, refs: [new WeakRef(owner), new WeakRef(pending)] };
}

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
async function followTurns() {
	const provider = fauxProvider();
	models.setProvider(provider.provider);
	const model = provider.getModel();
	await chat.configure({ model: { provider: model.provider, modelId: model.id } });
	const turns = 12;
	provider.setResponses(Array.from({ length: turns }, (_, i) => fauxAssistantMessage(`Receipt ${i}`)));
	const watch = await chat.watchView({ limit: 2, pollIntervalMs: 0 });
	const replaced = [];
	try {
		watch.start(async () => {});
		const signal = AbortSignal.timeout(20000);
		for (let i = 0; i < turns; i++) {
			replaced.push(new WeakRef(watch.value.entries[0]));
			const result = await chat.prompt(`Order ${i}`, { requestId: `order-${i}` });
			assert.equal(result.submission.status, "done");
			assert.ok(result.answerEntryId);
			while (watch.value.activeRun || watch.value.entries.at(-1)?.id !== result.answerEntryId)
				await delay(5, undefined, { signal });
			assert.equal(watch.value.entries.length, 2);
			assert.equal(watch.value.entries.at(-1).model[0].content[0].text, `Receipt ${i}`);
		}
		await collect();
		checkReleased(replaced);
		const retry = await chat.prompt("Order 0", { requestId: "order-0" });
		assert.equal(retry.answer.content[0].text, "Receipt 0");
		assert.equal(provider.state.callCount, turns);
		console.log(JSON.stringify({ persistent, turns, released: replaced.length, calls: provider.state.callCount }));
	} finally {
		await watch.stop();
	}
}

let retired;
try {
	retired = await retireReaders();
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
	await followTurns();
	assert.ok(await chat.snapshot());
} finally {
	await rt.close();
	await db?.close();
	await rm(dir, { recursive: true, force: true });
}

const retiredTransactions = ["commit", "rollback"].map(retireTransaction);
// A view may still hold its cleanup function after the source is gone.
await collect();
checkReleased(retired.refs);
for (const { token, refs } of retiredTransactions) {
	checkReleased(refs);
	assert.throws(() => useApplicationTransactionScope(token), /no longer active/);
}
for (const stop of retired.handles) stop();
