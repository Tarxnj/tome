import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { parseArgs } from "node:util";
import {
	createDocuments,
	createRuntime,
	defineDocument,
	defineSignal,
	defineWorkflow,
	InProcessEngine,
} from "../packages/agent/dist/index.js";
import { SqliteConversationStore } from "../packages/agent/dist/store/index.js";
import { createModels, fauxAssistantMessage, fauxProvider, Type } from "../packages/ai/dist/index.js";
import { applyDelta } from "@tome/kit/delta";
import { openNodeSqliteDatabase } from "../packages/kit/dist/sqlite/node.js";
import { SqliteDurableEngine } from "../packages/engine-sqlite/dist/index.js";

const { values } = parseArgs({
	options: {
		json: { type: "boolean" },
		quick: { type: "boolean" },
		trials: { type: "string" },
		dir: { type: "string" },
		only: { type: "string" },
	},
});
const { json: jsonOutput, quick, dir, only } = values;
const TRIALS = Number(values.trials ?? (quick ? 3 : 5));
if (!Number.isSafeInteger(TRIALS) || TRIALS < 1) throw new Error("--trials requires a positive integer");
const WARMUP = 1;

function detectFsType(targetDir) {
	if (process.platform !== "linux") return process.platform;
	try {
		const out = execFileSync("df", ["-T", targetDir], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
		const lines = out.trim().split("\n");
		const cols = lines.at(-1)?.trim().split(/\s+/);
		return cols?.[1] ?? "unknown";
	} catch {
		return "unknown";
	}
}

function chooseBaseDir() {
	if (dir) return resolve(dir);
	const defaultTmp = os.tmpdir();
	if (process.platform === "linux" && detectFsType(defaultTmp) === "tmpfs" && existsSync("/var/tmp")) {
		return "/var/tmp";
	}
	return defaultTmp;
}

const baseDir = chooseBaseDir();
const fsType = detectFsType(baseDir);

function percentile(sorted, p) {
	if (sorted.length === 0) return 0;
	const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
	return sorted[idx];
}

function median(values) {
	const sorted = [...values].sort((a, b) => a - b);
	const mid = Math.floor(sorted.length / 2);
	return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

async function runPool(total, concurrency, fn) {
	const latencies = new Array(total);
	let next = 0;
	let errors = 0;
	const worker = async () => {
		for (;;) {
			const i = next++;
			if (i >= total) return;
			const t0 = performance.now();
			try {
				await fn(i);
			} catch {
				errors++;
			}
			latencies[i] = performance.now() - t0;
		}
	};
	await Promise.all(Array.from({ length: Math.min(concurrency, total) }, () => worker()));
	return { latencies, errors };
}

async function measureWorkload(spec) {
	const runOne = async () => {
		const state = await spec.setup(spec.ops, spec.concurrency);
		try {
			const cpuStart = process.cpuUsage();
			const wallStart = performance.now();
			const { latencies, errors } = await spec.run(state, spec.ops, spec.concurrency);
			const wallMs = performance.now() - wallStart;
			const cpu = process.cpuUsage(cpuStart);
			const verified = await spec.verify(state, spec.ops);
			if (errors || verified !== spec.ops) {
				throw new Error(
					`Benchmark ${spec.name} failed integrity check: errors=${errors}, verified=${verified}/${spec.ops}`,
				);
			}
			const cpuMs = (cpu.user + cpu.system) / 1000;
			const sorted = [...latencies].sort((a, b) => a - b);
			return {
				opsPerSec: (spec.ops / wallMs) * 1000,
				wallMs,
				cpuPct: (cpuMs / wallMs) * 100,
				p50Ms: percentile(sorted, 50),
				p95Ms: percentile(sorted, 95),
				p99Ms: percentile(sorted, 99),
			};
		} finally {
			await spec.teardown?.(state);
		}
	};

	for (let w = 0; w < WARMUP; w++) {
		await runOne();
	}
	const trialResults = [];
	for (let t = 0; t < TRIALS; t++) {
		trialResults.push(await runOne());
	}
	const rates = trialResults.map((r) => r.opsPerSec);
	return {
		name: spec.name,
		ops: spec.ops,
		concurrency: spec.concurrency,
		trials: TRIALS,
		medianOpsPerSec: Math.round(median(rates)),
		minOpsPerSec: Math.round(Math.min(...rates)),
		maxOpsPerSec: Math.round(Math.max(...rates)),
		p50Ms: Number(median(trialResults.map((r) => r.p50Ms)).toFixed(2)),
		p95Ms: Number(median(trialResults.map((r) => r.p95Ms)).toFixed(2)),
		p99Ms: Number(median(trialResults.map((r) => r.p99Ms)).toFixed(2)),
		medianCpuPct: Number(median(trialResults.map((r) => r.cpuPct)).toFixed(1)),
		errors: 0,
		verifiedPerTrial: spec.ops,
	};
}

function makeSqliteWorkflowSpec(name, ops, concurrency, synchronous) {
	return {
		name,
		ops,
		concurrency,
		async setup(_ops, conc) {
			const dir = mkdtempSync(join(baseDir, `tome-bench-wf-${synchronous.toLowerCase()}-`));
			const db = await openNodeSqliteDatabase(join(dir, "engine.sqlite"));
			await db.exec(`PRAGMA synchronous = ${synchronous}`);
			const engine = await SqliteDurableEngine.open(db, { concurrency: conc, pollIntervalMs: 50, ownsDb: true });
			engine.register({
				workflows: [
					defineWorkflow({
						name: "echo",
						async run(wf, input) {
							return wf.step("s1", "work.echo", input);
						},
					}),
				],
				activities: { "work.echo": async (n) => n + 1 },
			});
			return { dir, db, engine };
		},
		run({ engine }, count, conc) {
			return runPool(count, conc, async (i) => {
				const runId = `wf-${i}`;
				await engine.startRun({ runId, workflow: "echo", input: i });
				const out = await engine.waitForRun(runId);
				if (out.status !== "completed" || out.value !== i + 1) throw new Error("Unexpected outcome");
			});
		},
		async verify({ db }) {
			const row = await db.get("SELECT COUNT(*) AS count FROM tome_engine_runs WHERE status = 'completed'");
			return Number(row?.count ?? 0);
		},
		async teardown({ dir, engine }) {
			await engine.close();
			rmSync(dir, { recursive: true, force: true });
		},
	};
}

function deltaWorkload(immutable) {
	const index = 4777;
	const options = { immutable };
	return {
		name: immutable ? "delta_immutable" : "delta_writable",
		ops: quick ? 12 : 50,
		concurrency: 1,
		setup() {
			const rows = Array.from({ length: 5000 }, (_, id) => ({
				id,
				title: `Blog outline ${id}`,
				labels: ["Work", "Read"],
				revision: 0,
			}));
			return { rows: applyDelta(rows, [], options), verified: 0 };
		},
		run(state, ops, concurrency) {
			return runPool(ops, concurrency, (i) => {
				const previous = state.rows;
				state.rows = applyDelta(previous, [["set", [index, "revision"], i + 1]], options);
				if (
					previous[index].revision === i &&
					state.rows[index].revision === i + 1 &&
					(state.rows[0] === previous[0]) === immutable
				)
					state.verified++;
			});
		},
		verify: (state) => state.verified,
	};
}

const workloads = [
	deltaWorkload(false),
	deltaWorkload(true),
	{
		name: "in_process_workflow",
		ops: quick ? 100 : 400,
		concurrency: 16,
		async setup() {
			const engine = new InProcessEngine();
			engine.register({
				workflows: [
					defineWorkflow({
						name: "echo",
						async run(wf, input) {
							return wf.step("s1", "work.echo", input);
						},
					}),
				],
				activities: { "work.echo": async (n) => n + 1 },
			});
			return { engine, verified: 0 };
		},
		async run(state, ops, conc) {
			return runPool(ops, conc, async (i) => {
				const runId = `ip-${i}`;
				await state.engine.startRun({ runId, workflow: "echo", input: i });
				const out = await state.engine.waitForRun(runId);
				if (out.status !== "completed" || out.value !== i + 1) throw new Error("Unexpected outcome");
				state.verified++;
			});
		},
		verify(state) {
			return state.verified;
		},
		async teardown({ engine }) {
			await engine.close();
		},
	},
	makeSqliteWorkflowSpec("sqlite_wal_normal_workflow", quick ? 80 : 200, 16, "NORMAL"),
	makeSqliteWorkflowSpec("sqlite_wal_full_workflow", quick ? 20 : 50, 16, "FULL"),
	{
		name: "sqlite_atomic_step_commit",
		ops: quick ? 80 : 200,
		concurrency: 16,
		async setup(_ops, conc) {
			const dir = mkdtempSync(join(baseDir, "tome-bench-atomic-"));
			const db = await openNodeSqliteDatabase(join(dir, "atomic.sqlite"));
			await db.exec("PRAGMA synchronous = NORMAL");
			await db.exec("CREATE TABLE app_counter (id TEXT PRIMARY KEY, total INTEGER NOT NULL) STRICT");
			await db.run("INSERT INTO app_counter (id, total) VALUES ('main', 0)");
			const engine = await SqliteDurableEngine.open(db, { concurrency: conc, pollIntervalMs: 50, ownsDb: true });
			engine.register({
				workflows: [
					defineWorkflow({
						name: "atomic-inc",
						async run(wf) {
							return wf.step("inc", "counter.inc", null);
						},
					}),
				],
				activities: {
					"counter.inc": async (_input, ctx) =>
						ctx.commit(async (tx) => {
							await tx.sql.run("UPDATE app_counter SET total = total + 1 WHERE id = 'main'");
							return true;
						}),
				},
			});
			return { dir, db, engine };
		},
		run({ engine }, ops, conc) {
			return runPool(ops, conc, async (i) => {
				const runId = `ac-${i}`;
				await engine.startRun({ runId, workflow: "atomic-inc", input: null });
				const out = await engine.waitForRun(runId);
				if (out.status !== "completed" || out.value !== true) throw new Error("Unexpected outcome");
			});
		},
		async verify({ db }) {
			const row = await db.get("SELECT total FROM app_counter WHERE id = 'main'");
			return Number(row?.total ?? 0);
		},
		async teardown({ dir, engine }) {
			await engine.close();
			rmSync(dir, { recursive: true, force: true });
		},
	},
	{
		name: "sqlite_signal_roundtrip",
		ops: quick ? 80 : 200,
		concurrency: 16,
		async setup(_ops, conc) {
			const dir = mkdtempSync(join(baseDir, "tome-bench-signal-"));
			const db = await openNodeSqliteDatabase(join(dir, "signal.sqlite"));
			await db.exec("PRAGMA synchronous = NORMAL");
			const Approval = defineSignal({
				name: "approval",
				schema: Type.Object({ approved: Type.Boolean(), seq: Type.Number() }),
			});
			const engine = await SqliteDurableEngine.open(db, { concurrency: conc, pollIntervalMs: 50, ownsDb: true });
			engine.register({
				workflows: [
					defineWorkflow({
						name: "wait-approval",
						signals: [Approval],
						async run(wf) {
							const wake = await wf.waitForSignal("approve", [Approval.key("k")]);
							if (wake.kind !== "signal") throw new Error("Unexpected timeout");
							return wake.value.seq;
						},
					}),
				],
				activities: {},
			});
			return { dir, db, engine, Approval, verified: 0 };
		},
		run(state, ops, conc) {
			return runPool(ops, conc, async (i) => {
				const runId = `sig-${i}`;
				await state.engine.startRun({ runId, workflow: "wait-approval", input: null });
				const delivery = await state.engine.sendSignal({
					runId,
					signal: state.Approval.name,
					key: "k",
					payload: { approved: true, seq: i },
				});
				if (delivery !== "delivered") throw new Error(`Unexpected delivery ${delivery}`);
				const out = await state.engine.waitForRun(runId);
				if (out.status !== "completed" || out.value !== i) throw new Error("Unexpected outcome");
				state.verified++;
			});
		},
		verify(state) {
			return state.verified;
		},
		async teardown({ dir, engine }) {
			await engine.close();
			rmSync(dir, { recursive: true, force: true });
		},
	},
	{
		name: "sqlite_document_retire_500",
		ops: quick ? 40 : 100,
		concurrency: 1,
		async setup() {
			const dir = mkdtempSync(join(baseDir, "tome-bench-docs-"));
			const db = await openNodeSqliteDatabase(join(dir, "docs.sqlite"));
			await db.exec("PRAGMA synchronous = NORMAL");
			const store = await SqliteConversationStore.open(db, { ownsDb: true });
			const Note = defineDocument({
				name: "scratchpad",
				scope: "task",
				schema: Type.Object({ text: Type.String() }),
				initial: () => ({ text: "" }),
			});
			const docs = createDocuments(store);
			await db.transaction(async (sql) => {
				for (let i = 0; i < 500; i++) {
					await store.prepareTaskDocumentStart(`bg-${i}`, { kind: "sqlite", sql, owner: db });
				}
			});
			for (let i = 0; i < 500; i++) {
				const h = await docs.acquire(Note, { runId: `bg-${i}` });
				await docs.write(h, { text: `background document ${i}` });
			}
			return { dir, db, store, docs, Note, verified: 0 };
		},
		run(state, ops) {
			return runPool(ops, 1, async (i) => {
				const runId = `hot-${i}`;
				await state.db.transaction(async (sql) => {
					await state.store.prepareTaskDocumentStart(runId, { kind: "sqlite", sql, owner: state.db });
				});
				const handle = await state.docs.acquire(state.Note, { runId });
				await state.docs.write(handle, { text: `active ${i}` });
				await state.db.transaction(async (sql) => {
					await state.store.prepareTaskDocumentRetirement(runId, { kind: "sqlite", sql, owner: state.db });
				});
				if ((await state.docs.open(state.Note, { runId })) === undefined) state.verified++;
			});
		},
		verify(state) {
			return state.verified;
		},
		async teardown({ dir, store }) {
			await store.close();
			rmSync(dir, { recursive: true, force: true });
		},
	},
	{
		name: "sqlite_agent_turn",
		ops: quick ? 20 : 50,
		concurrency: 8,
		async setup(ops, conc) {
			const dir = mkdtempSync(join(baseDir, "tome-bench-turn-"));
			const db = await openNodeSqliteDatabase(join(dir, "agent.sqlite"));
			await db.exec("PRAGMA synchronous = NORMAL");
			const store = await SqliteConversationStore.open(db);
			const engine = await SqliteDurableEngine.open(db, { concurrency: conc, pollIntervalMs: 50, ownsDb: true });
			const provider = fauxProvider();
			provider.setResponses(Array.from({ length: ops }, (_, i) => fauxAssistantMessage(`Reply ${i}`)));
			const models = createModels();
			models.setProvider(provider.provider);
			const model = provider.getModel();
			const runtime = createRuntime({
				models,
				store,
				engine,
				ownsStore: true,
				ownsEngine: true,
				pollIntervalMs: 50,
			});
			const convs = await Promise.all(
				Array.from({ length: conc }, () =>
					runtime.createConversation({ agent: { model: { provider: model.provider, modelId: model.id } } }),
				),
			);
			return { dir, runtime, convs, verified: 0 };
		},
		run(state, ops, conc) {
			return runPool(ops, conc, async (i) => {
				const conv = state.convs[i % state.convs.length];
				const res = await conv.prompt(`Hello ${i}`);
				if (res.submission.status !== "done" || res.answer === undefined) throw new Error("Turn failed");
				state.verified++;
			});
		},
		verify(state) {
			return state.verified;
		},
		async teardown({ dir, runtime }) {
			await runtime.close();
			rmSync(dir, { recursive: true, force: true });
		},
	},
];

const requested = only?.split(",");
for (const name of requested ?? []) {
	if (!workloads.some((w) => w.name === name)) {
		throw new Error(`Unknown workload '${name}'. Choose from ${workloads.map((w) => w.name).join(", ")}`);
	}
}
const selected = requested ? workloads.filter((w) => requested.includes(w.name)) : workloads;

const envInfo = {
	node: process.version,
	platform: `${os.platform()} ${os.arch()}`,
	cpus: os.cpus().length,
	cpuModel: os.cpus()[0]?.model ?? "unknown",
	storageDir: baseDir,
	filesystem: fsType,
	loadavg: os.loadavg().map((n) => Number(n.toFixed(2))),
	trials: TRIALS,
	warmup: WARMUP,
};

const results = [];
for (const workload of selected) {
	results.push(await measureWorkload(workload));
}

if (jsonOutput) {
	console.log(JSON.stringify({ env: envInfo, results }, null, 2));
} else {
	console.log(
		`tome benchmark | Node ${envInfo.node} | ${envInfo.platform} | ${envInfo.cpus} cores (${envInfo.cpuModel}) | ${envInfo.storageDir} (${envInfo.filesystem}) | load ${envInfo.loadavg.join(", ")} | ${TRIALS} trials + ${WARMUP} warmup`,
	);
	console.log("");
	console.log(
		`${"Workload".padEnd(28)} ${"Ops/trial".padStart(9)} ${"Conc".padStart(5)} ${"Median/s".padStart(9)} ${"Range/s".padStart(15)} ${"p50 ms".padStart(8)} ${"p95 ms".padStart(8)} ${"p99 ms".padStart(8)} ${"CPU %".padStart(7)} ${"Err".padStart(4)}`,
	);
	console.log("-".repeat(108));
	for (const r of results) {
		const range = `${r.minOpsPerSec}..${r.maxOpsPerSec}`;
		console.log(
			`${r.name.padEnd(28)} ${String(r.ops).padStart(9)} ${String(r.concurrency).padStart(5)} ${String(r.medianOpsPerSec).padStart(9)} ${range.padStart(15)} ${r.p50Ms.toFixed(2).padStart(8)} ${r.p95Ms.toFixed(2).padStart(8)} ${r.p99Ms.toFixed(2).padStart(8)} ${r.medianCpuPct.toFixed(1).padStart(7)} ${String(r.errors).padStart(4)}`,
		);
	}
}
