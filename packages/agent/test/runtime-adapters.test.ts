import { expectPresent } from "../../../test/expect-present.ts";
import { createModels, fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@tome/kit/context";
import { expect, it, vi } from "vitest";
import {
	conversationId,
	createActivityHost,
	createRegistry,
	createRuntime,
	defineAgent,
	defineState,
	defineWorkflow,
	InProcessEngine,
	MemoryConversationStore,
} from "../src/index.ts";
import { createWorkflowHookApi } from "../src/runtime/hook-workflow.ts";
import { LiveStreamHub } from "../src/stream/index.ts";

it("leaves settings, state and branches unchanged when a request arrived cancelled", async () => {
	const runtime = createRuntime({ models: createModels() });
	try {
		const chat = await runtime.createConversation({ agent: { maxTurns: 5 } });
		const state = defineState({ namespace: "rating", initial: () => 0 });
		const first = expectPresent((await runtime.store.appendEntries(chat.id, [{ kind: "note" }]))[0]);
		const reason = new Error("left");
		const context = withAbortSignal(AbortSignal.abort(reason), BACKGROUND_CONTEXT);
		await expect.soft(chat.configure({ maxTurns: 1 }, context)).rejects.toBe(reason);
		await expect.soft(chat.putState("rating", 1, undefined, context)).rejects.toBe(reason);
		await expect.soft(chat.writeState(state, 2, context)).rejects.toBe(reason);
		await expect.soft(chat.updateState(state, (rating) => rating + 1, context)).rejects.toBe(reason);
		await expect.soft(chat.fork(first.id, undefined, context)).rejects.toBe(reason);
		expect.soft(await chat.readState(state)).toBe(0);
		expect.soft((await chat.agent()).maxTurns).toBe(5);
		expect((await runtime.listConversations()).items).toHaveLength(1);
	} finally {
		await runtime.close();
	}
});

it.each(["before delivery", "during run lookup"])(
	"leaves a signal key available after cancellation %s",
	async (when) => {
		const task = defineWorkflow({
			name: "release",
			run: (ctx) => ctx.waitForSignal("approval", [{ signal: "answer", key: "one" }]),
		});
		const engine = new InProcessEngine();
		if (when === "during run lookup") Object.assign(engine, { validatesSignals: false, buffersSignals: false });
		const runtime = createRuntime({ models: createModels(), workflows: [task], engine, ownsEngine: true });
		try {
			const run = await runtime.startWorkflow(task, null);
			const reason = new Error("closed");
			const controller = new AbortController();
			const context = withAbortSignal(controller.signal, BACKGROUND_CONTEXT);
			if (when === "before delivery") controller.abort(reason);
			const delivery = run.signal("answer", "one", "yes", context);
			if (when === "during run lookup") controller.abort(reason);
			await expect(delivery).rejects.toBe(reason);
			expect(await run.signal("answer", "one", "no")).toBe("delivered");
			expect(await run.result()).toMatchObject({ status: "completed", value: { value: "no" } });
		} finally {
			await runtime.close();
		}
	},
);

it("rejects cancelled manual compaction without dispatching a job", async () => {
	const engine = new InProcessEngine();
	const start = vi.spyOn(engine, "startRun");
	const runtime = createRuntime({ models: createModels(), engine, ownsEngine: true });
	try {
		const chat = await runtime.createConversation();
		const cancelled = new Error("already left");
		await expect(
			chat.compact("priorities", withAbortSignal(AbortSignal.abort(cancelled), BACKGROUND_CONTEXT)),
		).rejects.toBe(cancelled);
		expect(start).not.toHaveBeenCalled();
	} finally {
		await runtime.close();
	}
});

it("reloads a target at most once and skips deleted conversations even with a read-only registry", async () => {
	const active = createRegistry();
	const runtime = createRuntime({
		models: createModels(),
		registry: { snapshot: () => active.snapshot(), subscribe: (receive) => active.subscribe(receive) },
	});
	try {
		const agent = defineAgent({ name: "writer", cwd: "/before" });
		const changed = defineAgent({ name: "writer", cwd: "/after", maxTurns: 3 });
		const first = await runtime.fromAgent(agent);
		const extra = await runtime.createConversation();
		expect(await runtime.reloadAgent(changed)).toEqual({
			extensionsReloaded: [],
			conversationsUpdated: [],
			registryVersion: 0,
		});
		expect((await first.agent()).cwd).toBe("/before");
		const preserve: "cwd"[] = ["cwd"];
		const pending = runtime.reloadAgent(changed, { conversations: "matching", preserveFields: preserve });
		preserve.pop();
		expect((await pending).conversationsUpdated).toEqual([first.id]);
		expect(await first.agent()).toMatchObject({ cwd: "/before", maxTurns: 3 });
		expect(
			(await runtime.reloadAgent(changed, { conversations: [extra.id, conversationId(777), extra.id] }))
				.conversationsUpdated,
		).toEqual([extra.id]);
		expect(await extra.agent()).toMatchObject({ cwd: "/after" });
		await extra.reloadAgent(agent);
		expect((await extra.agent()).cwd).toBe("/before");
	} finally {
		await runtime.close();
	}
});

it("preserves agent configuration and conversation metadata during asynchronous owner verification", async () => {
	const store = new MemoryConversationStore();
	const engine = new InProcessEngine();
	vi.spyOn(engine, "canOwnConversation").mockResolvedValue(true);
	const runtime = createRuntime({ models: createModels(), store, engine, ownsEngine: true, ownsStore: true });
	try {
		const metadata = { details: { name: "first" } };
		const agent = { activeTools: ["write"] };
		const opening = runtime.createConversation({ ownerRunId: "task", metadata, agent });
		metadata.details.name = "second";
		agent.activeTools[0] = "delete";
		const chat = await opening;
		expect((await store.getConversation(chat.id))?.metadata).toEqual({ details: { name: "first" } });
		expect(await chat.getState("tome.agent")).toMatchObject({ activeTools: ["write"] });
	} finally {
		await runtime.close();
	}
});

it("refuses new submissions after the runtime closes while awaiting the current run", async () => {
	const store = new MemoryConversationStore();
	const runtime = createRuntime({ store, models: createModels() });
	const chat = await runtime.createConversation();
	const arriving = Promise.withResolvers<void>();
	const reading = Promise.withResolvers<undefined>();
	vi.spyOn(store, "getActiveRun").mockImplementationOnce(() => {
		arriving.resolve();
		return reading.promise;
	});
	const pending = chat.submit({ type: "write", entry: { kind: "late" } });
	await arriving.promise;
	await runtime.close();
	reading.resolve(undefined);
	try {
		await expect(pending).rejects.toThrow(/closed/i);
		expect((await store.scanEntries({ conversationId: chat.id }, 10)).items).toHaveLength(0);
	} finally {
		await store.close();
	}
});

it("keeps the same owner constraint when an adapter cannot enumerate owned conversations", async () => {
	const store = new MemoryConversationStore();
	const { id } = await store.createConversation({ ownerRunId: "previous-task" });
	Object.defineProperty(store, "listOwnedConversations", { value: undefined });
	const engine = new InProcessEngine();
	Object.defineProperty(engine, "startRunForOwner", { value: undefined });
	const start = vi.spyOn(engine, "startRun");
	const runtime = createRuntime({ store, engine, models: createModels(), ownsStore: true, ownsEngine: true });
	try {
		const chat = expectPresent(await runtime.openConversation(id));
		await expect(runtime.listOwnedConversations("previous-task")).rejects.toThrow(/task-owned/);
		await expect(chat.compact()).rejects.toThrow(/task-owned/);
		await expect(chat.submit({ type: "input", content: "go" })).rejects.toThrow(/task-owned/);
		expect(start).not.toHaveBeenCalled();
		expect(await store.getActiveRun(id)).toBeUndefined();
	} finally {
		await runtime.close();
	}
});

it("supports minimal stores, callback model registries and request retries on the public conversation API", async () => {
	const store = new MemoryConversationStore();
	for (const key of ["readTransaction", "transaction", "listProgress"])
		Object.defineProperty(store, key, { value: undefined });
	const models = createModels();
	const script = fauxProvider();
	const model = script.getModel();
	script.setResponses([fauxAssistantMessage("ready")]);
	models.setProvider(script.provider);
	const errors: unknown[] = [];
	const engine = new InProcessEngine();
	Object.defineProperty(engine, "getSchedule", { value: undefined });
	const runtime = createRuntime({
		store,
		engine,
		models: () => models,
		ownsStore: true,
		ownsEngine: true,
		onReport: (issue, info) => {
			errors.push({ issue, info });
		},
	});
	try {
		const output = await runtime.run(defineAgent({ name: "writer" }), "hello", {
			agent: { model: { provider: model.provider, modelId: model.id } },
		});
		const chat = output.conversation;
		expect(output.answer?.content).toMatchObject([{ text: "ready" }]);
		await expect(runtime.getSchedule("draft")).rejects.toThrow(/durable schedules/);
		expect((await chat.snapshot()).entries.length).toBeGreaterThan(0);
		expect(await chat.liveProgress()).toEqual([]);
		const failing = new Error("client unavailable");
		const unsub = chat.subscribe(() => {
			throw failing;
		});
		const events = chat.watch();
		events.start(async () => {});
		await chat.putState("identity", "editor");
		await expect.poll(() => events.value).toMatchObject({ type: "state_changed", namespace: "identity" });
		expect(errors).toContainEqual({ issue: failing, info: { kind: "listener_error" } });
		unsub();
		await events.stop();
		const view = await chat.watchView({ namespaces: ["identity"] });
		expect(view.value.state).toEqual({ identity: "editor" });
		await view.stop();
		const steer = await chat.steer("later", { requestId: "rerun" });
		expect((await chat.steer("later", { requestId: "rerun" })).id).toBe(steer.id);
		await steer.wait();
		const follow = await chat.followUp("next", { requestId: "next" });
		expect((await chat.followUp("next", { requestId: "next" })).id).toBe(follow.id);
		await follow.wait();
		const [entry] = (await chat.snapshot()).entries;
		if (!entry) throw new Error("expected a prompt");
		const fork = await chat.fork(entry.id, { agent: { cwd: "/fork" } });
		expect((await fork.agent()).cwd).toBe("/fork");
	} finally {
		await runtime.close();
	}
});

it("buffers a plain signal once and verifies task ownership without store transactions", async () => {
	const store = new MemoryConversationStore();
	Object.defineProperty(store, "transaction", { value: undefined });
	const engine = Object.assign(new InProcessEngine(), { validatesSignals: false, buffersSignals: false });
	const start = vi.spyOn(engine, "startRun");
	const signal = vi.spyOn(engine, "sendSignal");
	const done = Promise.withResolvers<null>();
	const task = { name: "parent", run: () => done.promise };
	const runtime = createRuntime({
		store,
		engine,
		workflows: [task],
		models: createModels(),
		ownsStore: true,
		ownsEngine: true,
		trace: { trace: "global" },
	});
	try {
		await expect(runtime.startWorkflow({ ...task }, null)).rejects.toThrow(/v1 is not the registered/);
		const job = await runtime.startWorkflow(task, null, { concurrencyKey: "one", trace: { trace: "local" } });
		expect(start).toHaveBeenCalledWith(expect.objectContaining({ trace: { trace: "local" }, concurrencyKey: "one" }));
		const child = await runtime.createConversation({ ownerRunId: job.runId });
		expect((await runtime.listOwnedConversations(job.runId)).items).toMatchObject([{ id: child.id }]);
		expect(await job.signal("receipt", "a", 3)).toBe("delivered");
		expect(await job.signal("receipt", "a", 3)).toBe("duplicate");
		expect(signal).toHaveBeenCalledOnce();
		done.resolve(null);
		expect((await job.result()).status).toBe("completed");
	} finally {
		done.resolve(null);
		await runtime.close();
	}
});

it("does not expose child workflow support to a standalone activity", async () => {
	const store = new MemoryConversationStore();
	const stream = new LiveStreamHub();
	const { id } = await store.createConversation();
	const host = createActivityHost({
		store,
		stream,
		registry: createRegistry(),
		models: createModels,
		prepareTools: async () => {},
	});
	try {
		const context = { runId: "root", stepKey: "step", attempt: 1, signal: new AbortController().signal };
		const hook = createWorkflowHookApi(host, id, undefined, context, "standalone");
		expect(hook.runWorkflow).toBeUndefined();
		vi.spyOn(store, "getState")
			.mockResolvedValueOnce({ activeTools: ["read"], cwd: "/gone" })
			.mockResolvedValueOnce(undefined);
		expect((await hook.agent()).cwd).not.toBe("/gone");
	} finally {
		await host.close();
		stream.close();
		await store.close();
	}
});

it("rejects malformed registration and reports a secondary unsubscribe failure", () => {
	const workflows = [{ name: " ", run: async () => null }];
	expect(() => createRuntime({ models: createModels(), workflows })).toThrow(/non-empty/);
	const refused = new Error("failed to disconnect registry listener");
	const registry = createRegistry();
	const issues: unknown[] = [];
	expect(() =>
		createRuntime({
			models: createModels(),
			registry: {
				snapshot: () => registry.snapshot(),
				subscribe: () => () => {
					throw refused;
				},
			},
			activities: JSON.parse('{"bad":"value"}'),
			onReport: (error, info) => {
				issues.push({ error, info });
			},
		}),
	).toThrow(/must be a function/);
	expect(issues).toEqual([{ error: refused, info: { kind: "listener_error" } }]);
});

it("uses the stored provider session if an adapter returns no value after a concurrent update", async () => {
	const store = new MemoryConversationStore();
	const stream = new LiveStreamHub();
	const { id } = await store.createConversation();
	const host = createActivityHost({ store, stream, registry: createRegistry(), models: createModels });
	try {
		vi.spyOn(store, "updateState").mockImplementationOnce(async (conversation, namespace) => {
			await store.putState(conversation, namespace, { sessionId: "winner" });
			return undefined;
		});
		expect(await host.ensureProviderSessionId(id)).toBe("winner");
		expect(await host.ensureProviderSessionId(id)).toBe("winner");
	} finally {
		await host.close();
		stream.close();
		await store.close();
	}
});
it("rejects missing provider session storage instead of handing a transient ID to the model", async () => {
	const store = new MemoryConversationStore();
	const stream = new LiveStreamHub();
	const { id } = await store.createConversation();
	const host = createActivityHost({ store, stream, registry: createRegistry(), models: createModels });
	try {
		vi.spyOn(store, "updateState").mockResolvedValueOnce(undefined);
		await expect(host.ensureProviderSessionId(id)).rejects.toThrow(/provider session/i);
	} finally {
		await host.close();
		stream.close();
		await store.close();
	}
});

it("accepts observers that eagerly read their cursor before delivering commits", async () => {
	const store = new MemoryConversationStore();
	const source = store.observationSource.bind(store);
	const initial: Promise<unknown>[] = [];
	store.observationSource = (read) => {
		const view = source(read);
		initial.push(view.read(BACKGROUND_CONTEXT));
		return view;
	};
	const runtime = createRuntime({ store, ownsStore: true, models: createModels() });
	try {
		const [first] = await Promise.all(initial);
		expect(first).toMatchObject({ cursor: { revision: 0 } });
		const chat = await runtime.createConversation();
		const view = await chat.watchView({ namespaces: ["section"] });
		await store.putState(chat.id, "section", "review");
		view.start(async () => {});
		await expect.poll(() => view.value.state.section).toBe("review");
		await view.stop();
	} finally {
		await runtime.close();
	}
});
