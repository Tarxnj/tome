import * as observations from "../src/observations.ts";
import { setImmediate } from "node:timers/promises";
import { createModels } from "@tome/ai";
import { BACKGROUND_CONTEXT, withCancel } from "@tome/spine/context";
import { openObservedSqliteDatabase } from "@tome/spine/sqlite";
import { openNodeSqliteDatabase } from "@tome/spine/sqlite/node";
import { expect, it, vi } from "vitest";
import {
	conversationId,
	createRegistry,
	createRuntime,
	defineWorkflow,
	InProcessEngine,
	LiveStreamHub,
	MemoryConversationStore,
	ReplayTestEngine,
	SqliteConversationStore,
} from "../src/index.ts";

it.each(["source", "registry", "validation", "stream", "engine"])(
	"unwinds subscriptions when %s registration fails",
	async (stage) => {
		let attached = 0;
		function subscribe() {
			attached++;
			return () => {
				attached--;
			};
		}
		function fail(): never {
			throw new Error("not ready");
		}
		const registry = Object.assign(createRegistry(), {
			subscribe: stage === "registry" ? fail : subscribe,
			beforeChange: stage === "validation" ? fail : subscribe,
		});
		const store = new MemoryConversationStore();
		if (stage === "source") store.observationSource = fail;
		const stream = Object.assign(new LiveStreamHub(), { subscribeAll: stage === "stream" ? fail : subscribe });
		class RecoverableEngine extends InProcessEngine {
			readonly durableStartIds = true;
		}
		const engine = new RecoverableEngine();
		if (stage === "engine") engine.register = fail;
		const recovery = vi.spyOn(store, "listPendingRunDispatches");
		try {
			expect(() => createRuntime({ models: createModels(), store, stream, registry, engine })).toThrow("not ready");
			expect(attached).toBe(0);
			expect(recovery).not.toHaveBeenCalled();
		} finally {
			stream.close();
			await engine.close();
			await store.close();
		}
	},
);

it.each(["documents", "task", "view"])("detaches a pending first %s read without waiting for storage", async (kind) => {
	const gate = Promise.withResolvers<never>(),
		entered = Promise.withResolvers<void>();
	const stop = vi.fn();
	const read = () => {
		entered.resolve();
		return gate.promise;
	};
	const source = () => ({ read, subscribe: () => stop });
	const store = Object.assign(new MemoryConversationStore(), { observationSource: source });
	const engine = Object.assign(new InProcessEngine(), { taskTreeSource: source });
	const runtime = createRuntime({ models: createModels(), store, engine });
	const { context, cancel } = withCancel(BACKGROUND_CONTEXT);
	try {
		const chat = await runtime.createConversation();
		store.getActiveRun = read;
		const pending =
			kind === "view"
				? chat.watchView({}, context)
				: kind === "task"
					? runtime.watchTaskTree("pending")
					: runtime.watchDocuments();
		let failure: unknown;
		void pending.catch((error) => {
			failure = error;
		});
		await entered.promise;
		if (kind === "view") cancel(new Error("leave view"));
		else await runtime.close();
		await setImmediate();
		expect(stop).toHaveBeenCalledOnce();
		expect(failure).toMatchObject(kind === "view" ? { message: "leave view" } : { name: "RuntimeClosedError" });
	} finally {
		gate.reject(new Error("unblocked"));
		await runtime.close();
		await engine.close();
		await store.close();
	}
});

it("keeps replacements live after a stale stream release and skips a listener removed during delivery", () => {
	const events = new LiveStreamHub();
	const id = conversationId(1),
		calls: string[] = [];
	const listener = () => calls.push("current");
	let stop = () => {};
	events.subscribe(id, () => {
		stop();
		events.subscribeAll(() => calls.push("late"));
	});
	stop = events.subscribe(id, () => calls.push("removed"));
	const release = events.subscribeAll(listener);
	release();
	events.subscribeAll(listener);
	release();
	events.publish({ type: "run_start", conversationId: id, runId: "job" });
	expect(calls).toEqual(["current"]);
	events.close();
});

const engines = [InProcessEngine, ReplayTestEngine].map((Engine) => ({ Engine, name: Engine.name }));
it.each(engines)("does not notify a reattached engine observer twice for one close ($name)", async ({ Engine }) => {
	const engine = new Engine();
	let calls = 0;
	const listener = () => {
		if (++calls === 1) {
			stop();
			engine.subscribeChanges(listener);
		}
	};
	const stop = engine.subscribeChanges(listener);
	await engine.close();
	expect(calls).toBe(1);
});

it.each(engines)(
	"protects a live signal wait from changes made by task graph and tree consumers ($name)",
	async ({ Engine }) => {
		const engine = new Engine();
		const deadlineMs = Date.now() + 60_000;
		engine.register({
			workflows: [
				{
					name: "wait-for-review",
					async run(wf) {
						await wf.waitForSignal("review", [{ signal: "approve", key: "document" }], { deadlineMs });
						return "approved";
					},
				},
			],
			activities: {},
		});
		const runId = "review";
		try {
			await engine.startRun({ runId, workflow: "wait-for-review", input: null });
			const graph = engine.taskGraphSource();
			const wait = async () => (await graph.read(BACKGROUND_CONTEXT)).value.nodes[0]?.blocked;
			const original = expect.arrayContaining([
				{ kind: "sleep", until: deadlineMs },
				{ kind: "signal", subscriptions: [{ signal: "approve", key: "document" }] },
			]);
			await expect.poll(wait).toEqual(original);
			for (const source of [graph, engine.taskTreeSource(runId)]) {
				const reason = (await source.read(BACKGROUND_CONTEXT)).value.nodes[0]?.blocked.find(
					(wait) => wait.kind === "signal",
				);
				const address = reason?.subscriptions[0];
				if (!address) throw new Error("Expected a pending review");
				Object.assign(address, { key: "other" });
				expect.soft(await wait()).toEqual(original);
			}
			await engine.sendSignal({ runId, signal: "approve", key: "document", payload: null });
			expect(await engine.waitForRun(runId, AbortSignal.timeout(2000))).toEqual({
				status: "completed",
				value: "approved",
			});
		} finally {
			await engine.close();
		}
	},
);

it.each(engines)("reports a deadline-only wait as a timer ($name)", async ({ Engine }) => {
	const engine = new Engine();
	const deadlineMs = Date.now() + 60_000;
	engine.register({
		workflows: [
			{
				name: "alarm",
				async run(wf) {
					await wf.waitForSignal("clock", [], { deadlineMs });
					return null;
				},
			},
		],
		activities: {},
	});
	try {
		await engine.startRun({ runId: "alarm", workflow: "alarm", input: null });
		const source = engine.taskGraphSource();
		await expect
			.poll(async () => (await source.read(BACKGROUND_CONTEXT)).value.nodes[0]?.blocked)
			.toEqual([{ kind: "sleep", until: deadlineMs }]);
		await engine.cancelRun("alarm");
		expect(await engine.waitForRun("alarm")).toMatchObject({ status: "cancelled" });
		expect((await source.read(BACKGROUND_CONTEXT)).value.nodes).toEqual([]);
	} finally {
		await engine.close();
	}
});

it("releases only the closing store's subscriptions on a shared observed SQLite database", async () => {
	const db = await openObservedSqliteDatabase(await openNodeSqliteDatabase(":memory:"));
	const left = await SqliteConversationStore.open(db);
	const right = await SqliteConversationStore.open(db);
	const changed = vi.fn();
	try {
		left.observationSource(async () => null).subscribe?.(changed);
		const release = right.observationSource(async () => null).subscribe?.(changed);
		right.observationSource(async () => null).subscribe?.(changed);
		await left.close();
		await right.createConversation();
		expect(changed).toHaveBeenCalledOnce();
		release?.();
		const other = vi.fn();
		right.observationSource(async () => null).subscribe?.(other);
		await right.close();
		await db.exec("CREATE TABLE messages (id INTEGER)");
		await db.run("INSERT INTO messages VALUES (1)");
		expect(other).not.toHaveBeenCalled();
	} finally {
		await db.close();
	}
});

it("does not let an old release remove a replacement invalidation or validator", async () => {
	const memory = new MemoryConversationStore();
	const sqlite = await SqliteConversationStore.open(await openNodeSqliteDatabase(":memory:"), { ownsDb: true });
	const registry = createRegistry();
	try {
		const notice = vi.fn();
		const changed = memory.observationSource(async () => null);
		const subscriptions = [
			changed.subscribe?.bind(changed),
			sqlite.subscribeCommits.bind(sqlite),
			registry.subscribe.bind(registry),
			registry.beforeChange?.bind(registry),
		];
		for (const subscribe of subscriptions) {
			if (!subscribe) throw new Error("Missing registration API");
			const stale = subscribe(notice);
			stale();
			subscribe(notice);
			stale();
		}
		await memory.createConversation();
		await sqlite.createConversation();
		registry.install({ name: "example" });
		expect(notice).toHaveBeenCalledTimes(4);
	} finally {
		await memory.close();
		await sqlite.close();
	}
});

it("delivers a queued memory invalidation only to listeners present for the change", async () => {
	const store = new MemoryConversationStore();
	try {
		const source = store.observationSource(async () => null);
		const changed = vi.fn();
		const stop = source.subscribe?.(changed);
		const commit = store.createConversation();
		stop?.();
		source.subscribe?.(changed);
		await commit;
		expect(changed).not.toHaveBeenCalled();

		const next = store.createConversation();
		const late = vi.fn();
		source.subscribe?.(late);
		await Promise.all([next, store.createConversation()]);
		expect(late).toHaveBeenCalledOnce();
		expect(changed).toHaveBeenCalledOnce();
	} finally {
		await store.close();
	}
});

it("preserves the running engine's workflows if the new stream refuses registration", async () => {
	const engine = new InProcessEngine();
	const job = (result: string) => defineWorkflow({ name: "status", run: async () => result });
	engine.register({ workflows: [job("ready")], activities: {} });
	const stream = Object.assign(new LiveStreamHub(), {
		subscribeAll(): never {
			throw new Error("unavailable");
		},
	});
	try {
		expect(() => createRuntime({ engine, models: createModels(), workflows: [job("incomplete")], stream })).toThrow(
			"unavailable",
		);
		await engine.startRun({ runId: "check", workflow: "status", input: null });
		expect(await engine.waitForRun("check")).toEqual({ status: "completed", value: "ready" });
	} finally {
		stream.close();
		await engine.close();
	}
});

it("closes an observation delivered after the runtime has already shut down", async () => {
	const store = new MemoryConversationStore();
	const runtime = createRuntime({ models: createModels(), store });
	const watch = await observations.watchDocuments(store);
	const deferred = Promise.withResolvers<typeof watch>();
	const open = vi.spyOn(observations, "watchDocuments").mockReturnValueOnce(deferred.promise);
	try {
		const pending = runtime.watchDocuments();
		await runtime.close();
		deferred.resolve(watch);
		await expect(pending).rejects.toMatchObject({ name: "RuntimeClosedError" });
		await watch.closed;
	} finally {
		open.mockRestore();
		await watch.stop();
		await runtime.close();
		await store.close();
	}
});

it("rejects task observation on a custom engine with no tree", async () => {
	const engine = new InProcessEngine();
	try {
		Object.defineProperty(engine, "taskTreeSource", { value: undefined });
		await expect(observations.watchTaskTree(engine, "root")).rejects.toThrow(/task-tree observation/);
	} finally {
		await engine.close();
	}
});

it("distinguishes unavailable observation from a store without document snapshots", async () => {
	const store = new MemoryConversationStore();
	const identity = { name: "doc", scope: { kind: "session", sessionId: "here" }, key: "" } as const;
	const reader = store.readTransaction.bind(store);
	try {
		store.readTransaction = (read) => reader(async ({ documents: _, ...other }) => read(other));
		await expect(observations.watchDocument(store, identity)).rejects.toThrow(/support documents/);
		await expect(observations.watchDocuments(store)).rejects.toThrow(/support documents/);
		Object.defineProperty(store, "observationSource", { value: undefined });
		await expect(observations.watchDocument(store, identity)).rejects.toThrow(/document observation/);
		await expect(observations.watchDocuments(store)).rejects.toThrow(/document observation/);
	} finally {
		await store.close();
	}
});
