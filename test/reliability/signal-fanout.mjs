import { collect, checkReleased } from "./garbage-collection.mjs";
import assert from "node:assert/strict";

import { InProcessEngine } from "@tome/agent/engine";
import { performance } from "node:perf_hooks";

const engine = new InProcessEngine({ maxSettledRuns: 1 });
engine.register({
	activities: {},
	workflows: [
		{
			name: "check",
			async run(w) {
				await w.waitForSignal("wait", [{ signal: "go", key: "gate" }]);
				return "ok";
			},
		},
	],
});
const samples = [];
let n = 0;
async function batch(width, observers) {
	let notifications = 0;
	const refs = [];
	const off = Array.from({ length: observers }, () => {
		const state = { flags: new Array(256).fill(1) };
		refs.push(new WeakRef(state));
		return engine.subscribeChanges(() => {
			notifications += state.flags[0];
		});
	});
	const ids = Array.from({ length: width }, () => String(++n));
	await Promise.all(
		ids.map((runId) => engine.startRun({ workflow: "check", runId, input: { text: "a".repeat(4096) + runId } })),
	);
	const deadline = AbortSignal.timeout(30000);
	const pending = ids.map((id) => engine.waitForRun(id, deadline));
	for (const f of off) f();
	off.length = 0;
	const hits = notifications;
	assert.ok(hits > 0);
	await Promise.all(ids.map((runId) => engine.sendSignal({ runId, signal: "go", key: "gate", payload: 1 })));
	const done = await Promise.all(pending);
	assert.equal(done.filter((x) => x.status === "completed" && x.value === "ok").length, width);
	assert.equal(notifications, hits);
	assert.equal((await Promise.all(ids.map((id) => engine.getRun(id)))).filter(Boolean).length, 1);
	return refs;
}
try {
	for (let i = 0; i < 8; i++) await batch(64, 64);
	const baseline = (await collect()).heapUsed;
	const warmup = n;
	for (let i = 0; i < 12; i++) {
		const t = performance.now();
		const refs = [];
		for (let k = 0; k < 16; k++) refs.push(...(await batch(64, 64)));
		const elapsedMs = performance.now() - t;
		const used = (await collect()).heapUsed;
		checkReleased(refs);
		samples.push({ total: n, deltaKiB: Math.round((used - baseline) / 1024), elapsedMs: Math.round(elapsedMs) });
	}
	console.log(JSON.stringify({ version: process.version, baseline, observed: n - warmup, samples }, null, 2));
} finally {
	await engine.close();
}
