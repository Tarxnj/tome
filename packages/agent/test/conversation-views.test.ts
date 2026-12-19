import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { BACKGROUND_CONTEXT } from "@tome/core/context";
import { describe, expect, it } from "vitest";
import { createRuntime, defineExtension, defineTool, type ConversationView } from "../src/index.ts";
import { openNodeSqliteStore } from "../src/store/sqlite/node.ts";

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
async function until(predicate: () => boolean): Promise<void> {
	for (let count = 0; count < 1000; count++) {
		if (predicate()) return;
		await settle();
	}
	throw new Error("View did not reach the expected state");
}

describe("conversation views", () => {
	it("acquires chosen state and folds slow consumers without overlapping callbacks", async () => {
		const runtime = createRuntime({ models: createModels() });
		const chat = await runtime.createConversation();
		await chat.putState("notes", { text: "first" });
		const watch = await chat.watchView({ namespaces: ["notes"] });
		expect(watch.value.state).toEqual({ notes: { text: "first" } });
		const busy = Promise.withResolvers<void>();
		const entered = Promise.withResolvers<void>();
		const values: unknown[] = [];
		let active = 0;
		watch.start(async (call) => {
			if (call.kind !== "value") return;
			expect(active++).toBe(0);
			values.push(call.value.state.notes);
			if (values.length === 1) {
				entered.resolve();
				await busy.promise;
			}
			active--;
		});
		await chat.putState("notes", { text: "second" });
		await entered.promise;
		for (const text of ["third", "fourth", "fifth"]) await chat.putState("notes", { text });
		await settle();
		busy.resolve();
		await until(() => values.length === 2);
		expect(values).toEqual([{ text: "second" }, { text: "fifth" }]);
		await watch.stop();
		await chat.putState("notes", { text: "stopped" });
		await settle();
		expect(values).toHaveLength(2);
		await runtime.close();
	});

	it("reads one coherent native SQLite commit and ignores a rolled back transaction", async () => {
		const store = await openNodeSqliteStore(":memory:");
		const runtime = createRuntime({ models: createModels(), store, ownsStore: true });
		const chat = await runtime.createConversation();
		const views: ConversationView[] = [];
		const watch = await chat.watchView({ namespaces: ["counter"] });
		watch.start(async (call) => {
			if (call.kind === "value") views.push(call.value);
		});
		await store.transaction(async ({ store: bound }) => {
			await bound.appendEntries(chat.id, [{ kind: "one" }]);
			await bound.putState(chat.id, "counter", { count: 1 });
		});
		await until(() => views.length === 1);
		expect(views[0]?.entries.map((entry) => entry.kind)).toEqual(["one"]);
		expect(views[0]?.state.counter).toEqual({ count: 1 });
		await expect(
			store.transaction(async ({ store: bound }) => {
				await bound.appendEntries(chat.id, [{ kind: "rolled-back" }]);
				await bound.putState(chat.id, "counter", { count: 2 });
				throw new Error("rollback");
			}),
		).rejects.toThrow("rollback");
		await settle();
		expect(views).toHaveLength(1);
		expect((await chat.snapshot()).entries).toHaveLength(1);
		await watch.stop();
		await runtime.close();
	});

	it("late joins an executing tool with retained output and receives later output", async () => {
		const entered = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const finish = Promise.withResolvers<void>();
		const progress = Promise.withResolvers<void>();
		const tool = defineTool({
			name: "count",
			description: "Count",
			parameters: Type.Object({}),
			async execute(_args, api) {
				api.output("first\n");
				entered.resolve();
				await release.promise;
				api.output("second\n");
				await finish.promise;
				return {};
			},
		});
		const faux = fauxProvider();
		faux.setResponses([
			fauxAssistantMessage([fauxToolCall("count", {}, { id: "count" })], { stopReason: "toolUse" }),
			fauxAssistantMessage("done"),
		]);
		const models = createModels();
		models.setProvider(faux.provider);
		const runtime = createRuntime({
			models,
			extensions: [defineExtension({ name: "counter", tools: [tool] })],
			settings: { progress: { outputIntervalMs: 0 } },
		});
		const chat = await runtime.createConversation({ agent: { model: { provider: "faux", modelId: "faux-1" } } });
		chat.subscribe((event) => {
			if (event.type === "tool_progress" && event.output === "first\n") progress.resolve();
		});
		const submission = await chat.submit({ type: "input", content: "count" });
		await entered.promise;
		await progress.promise;
		const watch = await chat.watchView();
		expect(watch.value.live.tools).toEqual([
			{ callId: "count", name: "count", status: "running", output: "first\n" },
		]);
		expect(watch.value.activeRun).toBeDefined();
		const updates: ConversationView[] = [];
		watch.start(async (call) => {
			if (call.kind === "value") updates.push(call.value);
		});
		release.resolve();
		await until(() => updates.some((view) => view.live.tools[0]?.output.includes("second")));
		finish.resolve();
		expect((await submission.wait()).status).toBe("done");
		await chat.waitForIdle();
		await until(() => updates.some((view) => view.activeRun === undefined));
		await watch.stop();
		await runtime.close();
	});

	it("detaches observers and reports abort, listener failure and runtime closure", async () => {
		const runtime = createRuntime({ models: createModels() });
		const chat = await runtime.createConversation();
		const controller = new AbortController();
		const aborted = await chat.watchView({}, { ...BACKGROUND_CONTEXT, abortSignal: controller.signal });
		controller.abort();
		expect(await aborted.closed).toEqual({ kind: "aborted" });
		const failed = await chat.watchView();
		failed.start(async () => {
			throw new Error("bad renderer");
		});
		await chat.submit({ type: "write", entry: { kind: "one" } });
		expect((await failed.closed).kind).toBe("listener_error");
		let calls = 0;
		const observation = await chat.observeView({
			advance() {
				calls++;
			},
			end() {},
		});
		observation.detach();
		await chat.submit({ type: "write", entry: { kind: "two" } });
		await settle();
		expect(calls).toBe(0);
		const ended = await chat.watchView();
		await runtime.close();
		expect(await ended.closed).toEqual({ kind: "ended" });
		await expect(chat.watchView()).rejects.toThrow("closed");
	});
});
