import { BACKGROUND_CONTEXT } from "@tome/spine/context";
import { definePlugin, PluginHost } from "@tome/spine";
import { defineObject, sqliteObject, openObject } from "@tome/spine/objects";
import { openJobs } from "@tome/spine/jobs";
import { openChangeFeed, openMirror } from "@tome/spine/sqlite";
import { createFetchHandler, fetchObject } from "@tome/spine/http/fetch";
import { defineTable } from "@tome/tables";
import { openBrowserRuntime, openIndexedDbSqlite, openOpfsSqlite } from "@tome/browser";
import {
	ConversationTranscript,
	createOwnedConversation,
	createDocuments,
	defineDocument,
	defineExtension,
	defineTool,
	InProcessEngine,
} from "@tome/agent";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import initSQLite from "@sqlite.org/sqlite-wasm";
import { registerEngineConformance, registerStoreConformance } from "@tome/agent/conformance";
import { SqliteConversationStore } from "@tome/agent/store";
import { SqliteDurableEngine } from "@tome/engine-sqlite";

let sqlite, host, conversationId, model, documents;
const reports = [];
const CaseIndex = defineTable("browser.cases", Type.Object({ conversationId: Type.Integer() }));
const initialize = () => (sqlite ??= initSQLite());
const CaseNote = defineDocument({
	name: "browser.case-note",
	scope: "conversation",
	keyed: true,
	schema: Type.Object({ text: Type.String(), approved: Type.Boolean() }, { additionalProperties: false }),
	initial: () => ({ text: "", approved: false }),
});
const TaskScratch = defineDocument({
	name: "browser.review-scratch",
	scope: "task",
	history: "latest",
	schema: Type.Object({ stage: Type.String() }, { additionalProperties: false }),
	initial: () => ({ stage: "created" }),
});
const caseTasks = [
	{
		name: "browser.case-review",
		supervision: "drain",
		async run(ctx, input) {
			await ctx.startChild("review", {
				runId: "browser-case-child",
				workflow: "browser.case-review-child",
				input,
			});
			return { submitted: true };
		},
	},
	{
		name: "browser.case-review-child",
		async run(ctx, input) {
			await ctx.step("prepare", "browser.prepare-case", input);
			await ctx.waitForSignal("approve", [{ signal: "case.approve", key: "case-17" }]);
			await ctx.step("commit-approval", "browser.approve-case", input);
			return { approved: true };
		},
	},
];
const caseActivities = {
	async "browser.prepare-case"(_input, context) {
		const task = await documents.acquire(TaskScratch, { runId: context.runId });
		await documents.write(task, { stage: "waiting for approval" });
		return null;
	},
	async "browser.approve-case"(input) {
		const note = await documents.open(CaseNote, { conversationId: input.conversationId, key: "case-17" });
		await documents.write(note, { text: "Approved after offline reopen", approved: true });
		return null;
	},
};
const approval = defineTool({
	name: "approve",
	description: "Wait for a review",
	parameters: Type.Object({}),
	replay: "safe",
	async execute(_args, api) {
		if (!api.wake) return { kind: "sleep", signals: [{ signal: "approve", key: "review" }] };
		const count = (await host.store.getState(conversationId, "effects")) ?? 0;
		await host.store.putState(conversationId, "effects", count + 1, { idempotencyKey: "approval-effect" });
		return { output: [{ type: "text", text: "Approved offline" }] };
	},
});
async function open({ resumed = false, name = "tome-browser-acceptance", storage, lock = "reject" } = {}) {
	const scripted = fauxProvider();
	scripted.setResponses(
		resumed
			? [fauxAssistantMessage("Review completed offline.")]
			: [fauxAssistantMessage([fauxToolCall("approve", {}, { id: "approval-call" })], { stopReason: "toolUse" })],
	);
	const models = createModels();
	models.setProvider(scripted.provider);
	host = await openBrowserRuntime({
		name,
		storage,
		lock,
		sqlite: await initialize(),
		engine: { pollIntervalMs: 10, leaseMs: 500, workerId: "acceptance", reclaimOwnLeasesOnOpen: true },
		runtime: {
			models,
			workflows: caseTasks,
			activities: caseActivities,
			extensions: [defineExtension({ name: "approval", tools: [approval] })],
			onReport: (error, info) => reports.push({ error: String(error), kind: info.kind }),
		},
	});
	documents = createDocuments(host.store);
	model = scripted.getModel();
	return model;
}
async function cancellation() {
	const entered = Promise.withResolvers();
	const release = Promise.withResolvers();
	let root,
		normalAborted = false,
		protectedCalls = 0;
	host.engine.register({
		workflows: [
			{
				name: "isolation",
				async run(ctx) {
					root = ctx;
					await Promise.all([
						ctx.withCleanup(async (scope) => {
							entered.resolve();
							await release.promise;
							if (scope.signal.aborted) throw Error("Cleanup inherited user cancellation");
							await scope.withCleanup((inner) => inner.step("protected", "protected", null));
						}),
						(async () => {
							await release.promise;
							try {
								await ctx.step("unprotected", "protected", null);
							} catch {
								normalAborted = ctx.signal.aborted;
							}
						})(),
					]);
					return null;
				},
			},
		],
		activities: {
			protected: async () => {
				protectedCalls++;
				return null;
			},
		},
	});
	await host.engine.startRun({ runId: "isolation", workflow: "isolation", input: null });
	await entered.promise;
	const cancel = host.engine.cancelRun("isolation", "user cancellation");
	while (!root.signal.aborted) await new Promise((resolve) => setTimeout(resolve, 1));
	release.resolve();
	await cancel;
	return { normalAborted, protectedCalls, outcome: await host.engine.waitForRun("isolation") };
}
function storageDriver(storage) {
	return storage === "indexeddb" ? openIndexedDbSqlite : openOpfsSqlite;
}
async function application(storage) {
	const sql = await initialize();
	const open = () => storageDriver(storage)(sql, { name: "application-acceptance" });
	const db = await open();
	const queue = {
		name: "report",
		version: 1,
		request: Type.String(),
		input: Type.String(),
		progress: Type.Integer(),
		result: Type.String(),
	};
	const table = defineObject({
		name: "reports",
		version: 1,
		key: Type.String(),
		view: Type.String(),
		methods: { generate: { input: Type.String(), result: Type.Boolean() } },
	});
	const jobs = await openJobs(db, queue, { scope: "demo" });
	const reports = sqliteObject(table, db, {
		async authorize(_tx, { key, principal }) {
			if (principal !== "member") throw Error("denied");
			return key;
		},
		async read(tx, id) {
			return (await tx.get("SELECT body FROM reports WHERE id=?", id))?.body ?? "waiting";
		},
		methods: { generate: (tx, id, text) => jobs.submitIn(tx, id, text) },
	});
	const endpoint = fetchObject(reports, { limit: 512 });
	const host = new PluginHost([
		definePlugin({
			name: "reports",
			version: "1",
			start: () => ({
				objects: [reports],
				async handle({ request, respond, principal }) {
					return respond(await endpoint(request, principal, "order", principal));
				},
			}),
		}),
	]);
	try {
		await db.exec("CREATE TABLE reports(id TEXT PRIMARY KEY,body TEXT)");
		const origin = await openChangeFeed(db, {
			name: "member-reports",
			snapshot: async (sql) => (await sql.get("SELECT body FROM reports WHERE id='order'"))?.body ?? "waiting",
		});
		const projection = { name: "order", value: Type.String(), change: Type.String(), apply: (_prior, next) => next };
		const local = await openMirror(db, projection);
		await local.pull(origin.read);
		await host.start();
		const report = await openObject(host.connectObjects("member"), table, "order");
		const queued = await report.call("generate", "issue receipt");
		const duplicate = await report.call("generate", "issue receipt");
		await jobs.runNext(
			async ({ request }) => request.toUpperCase(),
			async (tx, { id, result }) => {
				await origin.writeIn(tx, async (sql) => {
					await sql.run("INSERT INTO reports VALUES(?,?)", id, result);
					return result;
				});
			},
		);
		await local.pull(origin.read);
		await report.refresh();
		const value = report.getSnapshot().value;
		await report.release();
		const dispatch = createFetchHandler({
			authenticate: (req) => req.headers.get("authorization") ?? undefined,
			handle: (call) => host.handle(call),
		});
		const received = await dispatch(
			new Request("https://app.test/reports", { headers: { authorization: "member" } }),
		);
		const denied = await dispatch(new Request("https://app.test/reports"));
		await host.close();
		await db.close();
		const reopened = await open();
		try {
			const restored = await openJobs(reopened, queue, { scope: "demo" });
			const saved = await openMirror(reopened, projection);
			return {
				queued,
				duplicate,
				value,
				fromFetch: await received.json(),
				denied: denied.status,
				restored: (await restored.get("order")).result,
				synced: (await saved.read()).value,
			};
		} finally {
			await reopened.close();
		}
	} finally {
		await host.close();
		await db.close();
	}
}
async function adapter(storage) {
	const db = await storageDriver(storage)(await initialize(), { name: "adapter-acceptance" });
	try {
		await db.exec("CREATE TABLE IF NOT EXISTS sample(id INTEGER PRIMARY KEY, value TEXT, blob BLOB, large INTEGER)");
		let expired;
		try {
			await db.transaction(async (tx) => {
				expired = tx;
				await tx.run("INSERT INTO sample VALUES(1,'rolled back',NULL,0)");
				throw Error("rollback");
			});
		} catch (error) {
			if (error.message !== "rollback") throw error;
		}
		const rolledBack = (await db.all("SELECT * FROM sample")).length === 0;
		let staleRejected = false;
		try {
			await expired.all("SELECT 1");
		} catch {
			staleRejected = true;
		}
		await db.transaction(async (tx) => {
			await tx.run(
				"INSERT INTO sample VALUES(2,?,?,?)",
				"committed",
				new Uint8Array([4, 5, 6]).subarray(1),
				9007199254740993n,
			);
		});
		const row = await db.get("SELECT * FROM sample WHERE id=2");
		const count = await db.runCounted("UPDATE sample SET value='updated' WHERE id=2");
		return { rolledBack, staleRejected, blob: [...row.blob], large: String(row.large), count };
	} finally {
		await db.close();
		await db.close();
	}
}
async function readOnlyOptions() {
	const actual = await initialize();
	let openedPools = 0;
	const tracked = {
		...actual,
		installOpfsSAHPoolVfs(...args) {
			openedPools++;
			return actual.installOpfsSAHPoolVfs(...args);
		},
	};
	try {
		const opened = await openBrowserRuntime({
			name: "readonly-runtime-options",
			sqlite: tracked,
			runtime: { models: createModels() },
			engine: { readOnly: true },
		});
		await opened.close();
		return { rejected: false, openedPools };
	} catch (error) {
		return { rejected: true, openedPools, name: error.name, error: String(error) };
	}
}
async function conformance(storage) {
	const tests = [];
	const runner = {
		describe(_name, body) {
			body();
		},
		it(name, body) {
			tests.push({ name, body });
		},
	};
	let counter = 0;
	registerEngineConformance(runner, "browser", async (use) => {
		const db = await storageDriver(storage)(await initialize(), { name: `engine-conformance-${++counter}` });
		const engine = await SqliteDurableEngine.open(db, { pollIntervalMs: 10, leaseMs: 500 });
		try {
			await use(engine);
		} finally {
			await engine.close();
			await db.close();
		}
	});
	registerStoreConformance(runner, "browser", async (use) => {
		const db = await storageDriver(storage)(await initialize(), { name: `store-conformance-${++counter}` });
		const store = await SqliteConversationStore.open(db);
		try {
			await use(store);
		} finally {
			await db.close();
		}
	});
	const passed = [];
	for (const test of tests) {
		try {
			await test.body();
		} catch (error) {
			throw new Error(
				`${test.name}: ${error.message}; ${JSON.stringify({ actual: error.actual, expected: error.expected })}`,
			);
		}
		passed.push(test.name);
	}
	return passed;
}

async function crossRead(ids, after = {}) {
	const note = await host.runtime.watchDocument(ids.case.documentIdentity, {
		after: after.document,
		pollIntervalMs: 10,
	});
	const task = await host.runtime.watchDocument(ids.case.taskDocumentIdentity, {
		after: after.taskDocument,
		pollIntervalMs: 10,
	});
	const tree = await host.runtime.watchTaskTree(ids.case.rootRunId, { after: after.tree, pollIntervalMs: 10 });
	try {
		return {
			assigned: await CaseIndex.get(host.store, "case-17"),
			owned: (await host.store.listOwnedConversations(ids.case.rootRunId)).items.map((chat) => chat.id),
			document: note.value,
			taskDocument: task.value,
			tree: tree.value,
			immutable:
				Object.isFrozen(note.value) &&
				Object.isFrozen(note.value.value.value) &&
				Object.isFrozen(tree.value.value.nodes),
		};
	} finally {
		await Promise.all([note.stop(), task.stop(), tree.stop()]);
	}
}
async function reconnectTranscript() {
	const chat = await host.runtime.createConversation();
	const transcript = new ConversationTranscript(
		(query, limit, context) => chat.entries(query, limit, undefined, context),
		{ pageSize: 2 },
	);
	const save = (start, count) =>
		host.store.appendEntries(
			chat.id,
			Array.from({ length: count }, (_, i) => ({ kind: "note", data: start + i })),
		);
	await save(1, 4);
	transcript.merge(await chat.snapshot(transcript.window));
	await save(5, 7);
	const watch = await chat.watchView({ ...transcript.window, pollIntervalMs: 0 });
	try {
		const page = watch.value;
		transcript.merge(page);
		const latest = Promise.withResolvers();
		watch.start((event) => {
			if (event.kind === "value" && event.value.entries.at(-1)?.data === 11) latest.resolve(event.value);
		});
		const view = transcript.merge(await latest.promise);
		const gap = view.items.find((item) => item.kind === "gap");
		if (!gap) throw new Error("Expected a gap between the reconnect page and the newest entries");
		const partial = await transcript.fillGap(gap, BACKGROUND_CONTEXT);
		const remaining = partial.items.find((item) => item.kind === "gap");
		if (!remaining) throw new Error("Expected a continuation for a gap larger than the page size");
		const filled = await transcript.fillGap(remaining, BACKGROUND_CONTEXT);
		return {
			initial: page.entries.map((row) => row.data),
			rows: filled.items.flatMap((item) => (item.kind === "entry" ? [item.entry.data] : [])),
		};
	} finally {
		await watch.stop();
	}
}

const commands = {
	reconnectTranscript,
	async open(options) {
		await open(options ?? {});
		return true;
	},
	async seed() {
		const parked = Promise.withResolvers();
		const stop = host.runtime.subscribe((event) => {
			if (event.type === "tool_parked") parked.resolve(event.runId);
		});
		const conv = await host.runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id } },
		});
		conversationId = conv.id;
		const caseDocument = await host.store.transaction(async ({ documents: txDocuments, store }) => {
			const note = await txDocuments.create(
				CaseNote,
				{ conversationId: conv.id, key: "case-17" },
				{ text: "Committed before reload", approved: false },
			);
			await store.appendEntries(conv.id, [{ kind: "case.created", data: { key: "case-17" } }]);
			return note;
		});
		await host.store.transaction(async (tx) => {
			await host.engine.startRunInTransaction(tx, {
				runId: "browser-case-root",
				workflow: "browser.case-review",
				input: { conversationId: conv.id },
			});
			const assigned = await createOwnedConversation(host.engine, tx, { ownerRunId: "browser-case-root" });
			await CaseIndex.put(tx.store, "case-17", { conversationId: assigned.id });
		});
		const reviewDeadline = Date.now() + 5000;
		while (
			(await host.engine.getRunRecord("browser-case-root"))?.status !== "completing" ||
			(await host.engine.getRunRecord("browser-case-child"))?.status !== "suspended"
		) {
			if (Date.now() > reviewDeadline)
				throw new Error(
					`Review did not park: ${JSON.stringify({
						root: await host.engine.getRunRecord("browser-case-root"),
						child: await host.engine.getRunRecord("browser-case-child"),
						reports,
					})}`,
				);
			await new Promise((resolve) => setTimeout(resolve, 5));
		}
		const scratch = await documents.open(TaskScratch, { runId: "browser-case-child" });
		await host.store.putState(conv.id, "note", { text: "draft" });
		const [entry] = await host.store.appendEntries(conv.id, [{ kind: "note", data: "draft" }]);
		await host.store.putState(conv.id, "note", { text: "approved" });
		const submission = await conv.submit({
			type: "input",
			content: "Wait for approval",
			requestId: "browser-request",
		});
		const runId = await parked.promise;
		stop();
		while ((await host.engine.getRunRecord(runId)).status !== "suspended")
			await new Promise((resolve) => setTimeout(resolve, 5));
		return {
			conversationId,
			runId,
			entryId: entry.id,
			submissionId: submission.submissionId,
			case: {
				rootRunId: "browser-case-root",
				childRunId: "browser-case-child",
				documentIdentity: caseDocument.identity,
				taskDocumentIdentity: scratch.identity,
				taskIncarnation: scratch.incarnation,
			},
		};
	},
	async read(ids) {
		conversationId = ids.conversationId;
		return {
			current: await host.store.getState(conversationId, "note"),
			historical: await host.store.getState(conversationId, "note", { atEntryId: ids.entryId }),
			status: (await host.engine.getRunRecord(ids.runId)).status,
		};
	},
	async approve(ids) {
		conversationId = ids.conversationId;
		const conv = await host.runtime.openConversation(conversationId);
		await host.runtime.sendSignal(ids.runId, "approve", "review", { ok: true });
		await conv.waitForIdle();
		const view = await conv.snapshot();
		return {
			status: (await host.engine.getRunRecord(ids.runId)).status,
			effects: await host.store.getState(conversationId, "effects"),
			view,
			reports,
		};
	},
	async legacy() {
		const engine = new InProcessEngine();
		engine.register({
			workflows: [{ name: "legacy", run: (ctx) => ctx.nonCancellable(async () => ctx.now("now")) }],
			activities: {},
		});
		await engine.startRun({ runId: "legacy", workflow: "legacy", input: null });
		try {
			return await engine.waitForRun("legacy");
		} finally {
			await engine.close();
		}
	},
	async crossRead({ ids, after }) {
		return crossRead(ids, after);
	},
	async crossFinish(ids) {
		const scratch = await documents.open(TaskScratch, { runId: ids.case.childRunId });
		const terminalObservation = Promise.withResolvers();
		const tree = await host.runtime.watchTaskTree(ids.case.rootRunId, { pollIntervalMs: 10 });
		tree.start(async (call) => {
			if (call.kind === "failed") {
				terminalObservation.reject(call.error);
				return;
			}
			if (!call.value.value.nodes.some((node) => node.runId === ids.case.childRunId && node.status === "completed"))
				return;
			try {
				const observed = await host.runtime.watchDocument(ids.case.taskDocumentIdentity, { pollIntervalMs: 10 });
				try {
					terminalObservation.resolve({ tree: call.value, taskDocument: observed.value });
				} finally {
					await observed.stop();
				}
			} catch (error) {
				terminalObservation.reject(error);
			}
		});
		try {
			await host.engine.sendSignal({
				runId: ids.case.childRunId,
				signal: "case.approve",
				key: "case-17",
				payload: { approved: true },
			});
			const outcome = await host.engine.waitForRun(ids.case.rootRunId, AbortSignal.timeout(5000));
			const observedTerminal = await terminalObservation.promise;
			let expiredHandleRejected = false;
			let expiredHandleError;
			try {
				await documents.write(scratch, { stage: "invalid after terminal" });
			} catch (error) {
				expiredHandleRejected = true;
				expiredHandleError = String(error);
			}
			return {
				outcome,
				observedTerminal,
				expiredHandleRejected,
				expiredHandleError,
				snapshot: await crossRead(ids),
			};
		} finally {
			await tree.stop();
		}
	},
	async verifyIndexedDb() {
		const sql = await initialize(),
			options = { name: "failure-recovery" };
		const db = await openIndexedDbSqlite(sql, options);
		const put = IDBObjectStore.prototype.put;
		let failed = false,
			sealed = false;
		try {
			await db.exec(
				"CREATE TABLE journal (name TEXT PRIMARY KEY, content BLOB); INSERT INTO journal VALUES ('saved',zeroblob(180000));",
			);
			IDBObjectStore.prototype.put = function (...args) {
				const result = put.apply(this, args);
				this.transaction.abort();
				return result;
			};
			try {
				await db.transaction(async (tx) => {
					await tx.exec("DELETE FROM journal; INSERT INTO journal VALUES ('lost',zeroblob(330000));");
				});
			} catch {
				failed = true;
			}
			try {
				await db.get("SELECT count(*) FROM journal");
			} catch {
				sealed = true;
			}
		} finally {
			IDBObjectStore.prototype.put = put;
			await db.close();
		}
		const next = await openIndexedDbSqlite(sql, options);
		let restored;
		try {
			restored = await next.all("SELECT name,length(content) AS size FROM journal");
			await next.run("UPDATE journal SET content=zeroblob(100)");
			await next.exec("VACUUM");
			await next.get("UPDATE journal SET name='returned' RETURNING name");
		} finally {
			await next.close();
		}
		const small = await openIndexedDbSqlite(sql, options);
		let compact;
		try {
			compact = await small.all("SELECT name, length(content) AS size FROM journal");
		} finally {
			await small.close();
		}
		// Preserve content and length, but break the block addressing. A reopen must fail closed.
		const raw = await new Promise((resolve, reject) => {
			const request = indexedDB.open(`tome:sqlite:${options.name}`);
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});
		try {
			await new Promise((resolve, reject) => {
				const tx = raw.transaction("main", "readwrite");
				const store = tx.objectStore("main");
				const first = store.get(0);
				first.onsuccess = () => {
					store.delete(0);
					store.put(first.result, 1);
				};
				tx.oncomplete = resolve;
				tx.onabort = () => reject(tx.error);
			});
		} finally {
			raw.close();
		}
		let malformed = false;
		try {
			const bad = await openIndexedDbSqlite(sql, options);
			await bad.close();
		} catch (error) {
			malformed = /Incomplete IndexedDB database/.test(String(error));
		}
		return { failed, sealed, restored, compact, malformed };
	},
	conformance,
	cancellation,
	adapter,
	application,
	readOnlyOptions,
	async close() {
		await host.close();
		return true;
	},
};
self.onmessage = async ({ data }) => {
	try {
		self.postMessage({ id: data.id, ok: true, value: await commands[data.command](data.value) });
	} catch (error) {
		self.postMessage({ id: data.id, ok: false, name: error.name, error: String(error.stack ?? error) });
	}
};
