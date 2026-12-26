import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { testManagedWorkflows } from "./test-managed-workflows.mjs";
import { Miniflare } from "miniflare";

const root = fileURLToPath(new URL("..", import.meta.url));
const consumer = path.resolve(process.argv[2] ?? root);
const examples = path.join(consumer, "node_modules/@tome/codemode/examples/cloudflare");
const persistence = mkdtempSync(path.join(tmpdir(), "tome-workers-"));
const dataWorker = `
import { DurableObject } from "cloudflare:workers";
import { createDurableObjectAlarmScheduler, DurableObjectSqliteDatabase } from "@tome/spine/sqlite/cloudflare";
import { SqliteConversationStore } from "@tome/agent/store";
import { createOwnedConversation } from "@tome/agent";
import { defineTable } from "@tome/tables";
import { Type } from "typebox";
import { SqliteDurableEngine } from "@tome/engine-sqlite";
import { createCloudflarePhotonImages } from "@tome/images/cloudflare";
import { fromBase64, imageDimensions } from "@tome/images";

const caseRows = defineTable("alarm.review", Type.Object({conversationId: Type.Integer()}));

async function openAlarmEngine(storage) {
	const db = new DurableObjectSqliteDatabase(storage);
	await db.exec("CREATE TABLE IF NOT EXISTS alarm_hits (id TEXT PRIMARY KEY, count INTEGER NOT NULL) STRICT");
	await db.run("INSERT OR IGNORE INTO alarm_hits (id, count) VALUES ('run', 0)");
	const engine = await SqliteDurableEngine.open(db, {
		hostTimers: false,
		onWake: createDurableObjectAlarmScheduler(storage),
		ownsDb: true,
	});
	engine.register({
		workflows: [
			{
				name: "do-alarmed",
				async run(wf) {
					const first = await wf.step("first", "alarm.hit", null);
					const t0 = await wf.now("t0");
					await wf.sleepUntil("nap", t0 + 500);
					const second = await wf.step("second", "alarm.hit", null);
					return { first, second };
				},
			},
		],
		activities: {
			"alarm.hit": async (_input, ctx) =>
				ctx.commit(async (tx) => {
					await tx.sql.run("UPDATE alarm_hits SET count = count + 1 WHERE id = 'run'");
					const row = await tx.sql.get("SELECT count FROM alarm_hits WHERE id = 'run'");
					return row.count;
				}),
		},
	});
	return { db, engine };
}

export class State extends DurableObject {
	async startAlarmWorkflow() {
		const { db, engine } = await openAlarmEngine(this.ctx.storage);
		const store = await SqliteConversationStore.open(db);
		try {
			await store.transaction(async tx => {
				await engine.startRunInTransaction(tx, { runId: "alarm-job-1", workflow: "do-alarmed", input: null });
				const chat = await createOwnedConversation(engine, tx, { ownerRunId: "alarm-job-1" });
				await caseRows.put(tx.store, "review", { conversationId: chat.id });
			});
			const wake = await engine.drive();
			const alarmAt = await this.ctx.storage.getAlarm();
			const record = await engine.getRunRecord("alarm-job-1");
			return { status: record?.status, wakeAt: wake.at ?? null, alarmAt };
		} finally {
			await store.close();
			await engine.close();
		}
	}

	async alarm() {
		const { engine } = await openAlarmEngine(this.ctx.storage);
		try {
			await engine.drive();
		} finally {
			await engine.close();
		}
	}

	async alarmWorkflowStatus() {
		const { db, engine } = await openAlarmEngine(this.ctx.storage);
		const store = await SqliteConversationStore.open(db);
		try {
			const run = await engine.getRun("alarm-job-1");
			const row = await db.get("SELECT count FROM alarm_hits WHERE id = 'run'");
			const alarmAt = await this.ctx.storage.getAlarm();
			const caseRow = await caseRows.get(store, "review");
			const owned = await store.listOwnedConversations("alarm-job-1");
			const ownedConversationFound = !!caseRow && owned.items.some(chat => chat.id === caseRow.conversationId);
			return { run, hits: row?.count ?? 0, alarmAt, ownedConversationFound };
		} finally {
			await store.close();
			await engine.close();
		}
	}

	async save() {
		const db = new DurableObjectSqliteDatabase(this.ctx.storage);
		const store = await SqliteConversationStore.open(db);
		try {
			const existing = await store.listConversations(10);
			const previous = existing.items.length
				? await store.scanEntries({ conversationId: existing.items[0].id }, 1)
				: undefined;
			const conv = await store.createConversation({ metadata: { kind: "worker-check" } });
			let commits = 0;
			const stop = store.subscribeCommits(() => { commits++; });
			const [entry] = await store.transaction(async ({ store: tx }) => {
				await tx.putState(conv.id, "revision", 1);
				return tx.appendEntries(conv.id, [{ kind: "check", data: "saved" }]);
			});
			const saved = await store.readTransaction(async (view) => {
				if (await view.getState(conv.id, "revision") !== 1) throw new Error("Missing committed state");
				return view.getEntry(conv.id, entry.id);
			});
			stop();
			if (commits !== 1) throw new Error("Expected one committed Worker transaction");
			const all = await store.listConversations(10);
			return { saved: saved.data, count: all.items.length, previous: previous?.items[0]?.data ?? null };
		} finally {
			await store.close();
			await db.close();
		}
	}
}

export default {
	async fetch(request, env) {
		const pathname = new URL(request.url).pathname;
		if (pathname === "/store")
			return Response.json(await env.STATE.getByName("check").save());
		if (pathname === "/alarm-start")
			return Response.json(await env.STATE.getByName("alarm-check").startAlarmWorkflow());
		if (pathname === "/alarm-status")
			return Response.json(await env.STATE.getByName("alarm-check").alarmWorkflowStatus());
		const fixture = fromBase64("iVBORw0KGgoAAAANSUhEUgAAABQAAAAKCAYAAAC0VX7mAAAAYklEQVR4Ae3AA6AkWZbG8f937o3IzKdyS2Oubdu2bdu2bdu2bWmMnpZKr54yMyLu+Xa3anqmhztr1a/+8R//8R/zH4fKfywq/7Go/Mei8h+Lyn8sKv+xqPzHovIfi8p/LP4RJMwDSRuv2mIAAAAASUVORK5CYII=");
		const result = await createCloudflarePhotonImages().prepare(fixture, "image/png", {
			maxBytes: 10000, maxWidth: 10, maxHeight: 10,
		});
		return Response.json({ dimensions: imageDimensions(fromBase64(result.data), result.mimeType) });
	},
};
`;

async function manifest(contents, name) {
	const wasm = new Map();
	const result = await build({
		stdin: { contents, resolveDir: consumer, loader: "ts", sourcefile: `${name}.ts` },
		bundle: true,
		platform: "browser",
		format: "esm",
		target: "es2022",
		write: false,
		external: ["cloudflare:*", "node:*"],
		logLevel: "silent",
		plugins: [
			{
				name: "compiled-wasm",
				setup(builder) {
					builder.onResolve({ filter: /\.wasm$/ }, (args) => {
						const source = createRequire(path.join(args.resolveDir, "resolve.cjs")).resolve(args.path);
						const name = path.basename(source);
						wasm.set(name, source);
						return { path: `./${name}`, external: true };
					});
				},
			},
		],
	});
	return {
		mainModule: "worker.mjs",
		modules: {
			"worker.mjs": { type: "esm", contents: result.outputFiles[0].text },
			...Object.fromEntries(
				Array.from(wasm, ([name, source]) => [name, { type: "wasm", contents: readFileSync(source) }]),
			),
		},
	};
}

async function json(response) {
	const text = await response.text();
	assert(response.ok, text);
	return JSON.parse(text);
}

let miniflare;
try {
	const [session, sandbox, data] = await Promise.all([
		manifest(readFileSync(path.join(examples, "session/src/index.ts"), "utf8"), "session"),
		manifest(readFileSync(path.join(examples, "sandbox/src/index.ts"), "utf8"), "sandbox"),
		manifest(dataWorker, "data"),
	]);
	const storage = { type: "durable-object", storage: "sqlite" };
	const binding = (worker, exportName) => ({ type: "durable-object", worker, exportName });
	const options = {
		resourcePersistencePath: persistence,
		enableDevRegistry: false,
		telemetry: { enabled: false },
		workers: [
			{
				name: "session",
				manifest: session,
				env: { SESSION: binding("session", "Session"), SANDBOX: binding("sandbox", "Sandbox") },
				exports: { Session: storage },
			},
			{
				name: "sandbox",
				manifest: sandbox,
				env: { LOCAL: binding("sandbox", "Sandbox") },
				exports: { Sandbox: storage },
			},
			{
				name: "data",
				compatibilityFlags: ["nodejs_compat"],
				manifest: data,
				env: { STATE: binding("data", "State") },
				exports: { State: storage },
			},
		].map((config) => ({ config: { compatibilityDate: "2026-04-22", ...config } })),
	};
	miniflare = new Miniflare(options);
	const sessionWorker = await miniflare.getWorker("session");
	const values = [];
	for (let i = 0; i < 2; i++) {
		const result = await json(
			await sessionWorker.fetch("http://check/", { method: "POST", body: "return await tools.count({ add: 2 })" }),
		);
		assert.equal(result.ok, true);
		values.push(result.value);
		if (i === 0) {
			const invalid = await json(
				await sessionWorker.fetch("http://check/", { method: "POST", body: "return await tools.count({})" }),
			);
			assert.equal(invalid.ok, false);
			assert.match(invalid.error.message, /finite/i);
		}
	}
	assert.deepEqual(values, [2, 4]);
	assert.equal((await sessionWorker.fetch("http://check/")).status, 405);
	assert.equal((await (await miniflare.getWorker("sandbox")).fetch("http://check/")).status, 404);
	console.log("workerd cross-Worker codemode", JSON.stringify(values));

	const dataWorkerStub = await miniflare.getWorker("data");
	const saved = [];
	for (let i = 0; i < 2; i++) saved.push(await json(await dataWorkerStub.fetch("http://check/store")));
	assert.deepEqual(saved, [
		{ saved: "saved", count: 1, previous: null },
		{ saved: "saved", count: 2, previous: "saved" },
	]);
	const image = await json(await dataWorkerStub.fetch("http://check/image"));
	assert.deepEqual(image.dimensions, { width: 10, height: 5 });
	console.log("workerd Photon resize", JSON.stringify(image));

	await miniflare.dispose();
	miniflare = new Miniflare(options);
	const reopened = await json(await (await miniflare.getWorker("data")).fetch("http://check/store"));
	assert.deepEqual(reopened, { saved: "saved", count: 3, previous: "saved" });
	console.log("workerd SQLite continuity across restart", JSON.stringify([...saved, reopened]));

	const alarmWorker = await miniflare.getWorker("data");
	const startedAlarm = await json(await alarmWorker.fetch("http://check/alarm-start"));
	assert.equal(startedAlarm.status, "suspended");
	assert.equal(typeof startedAlarm.wakeAt, "number");
	assert.equal(typeof startedAlarm.alarmAt, "number");
	let alarmStatus;
	const deadline = Date.now() + 15_000;
	while (Date.now() < deadline) {
		alarmStatus = await json(await alarmWorker.fetch("http://check/alarm-status"));
		if (alarmStatus.run?.status === "completed") break;
		await new Promise((resolve) => setTimeout(resolve, 40));
	}
	assert.deepEqual(alarmStatus, {
		run: { status: "completed", value: { first: 1, second: 2 } },
		hits: 2,
		alarmAt: null,
		ownedConversationFound: true,
	});
	console.log("workerd Durable Object alarm workflow", JSON.stringify(alarmStatus));
} finally {
	await miniflare?.dispose();
	rmSync(persistence, { recursive: true, force: true, maxRetries: 5 });
}
await testManagedWorkflows(consumer);
