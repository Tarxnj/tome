import { expectPresent } from "../../../test/expect-present.ts";
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { describe, expect, it } from "vitest";
import {
	ConversationTranscript,
	createRuntime,
	defineEntry,
	MemoryConversationStore,
	defineExtension,
	defineState,
	defineTool,
	defineWorkflow,
	section,
} from "../src/index.ts";
import { openNodeSqliteStore } from "../src/store/sqlite/node.ts";

describe("Custom durable workflows, typed state definitions, and UI snapshot reconnect", () => {
	it("registers custom workflows and activities, guards built-in collisions, and supports startWorkflow/workflow handles", async () => {
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);

		const badBuiltinWf = defineWorkflow({
			name: "tome.agentLoop",
			async run() {
				return null;
			},
		});
		expect(() => createRuntime({ models, workflows: [badBuiltinWf] })).toThrow(/built-in workflow/);
		expect(() =>
			createRuntime({
				models,
				activities: {
					"turn.prepare": async () => null,
				},
			}),
		).toThrow(/built-in activity/);

		const billingWf = defineWorkflow<{ readonly invoiceId: string }, { readonly paidBy: string }>({
			name: "app.invoice.collect",
			version: 1,
			async run(wf, input) {
				await wf.step("notify", "billing.notify", { invoiceId: input.invoiceId });
				const wake = await wf.waitForSignal<{ readonly payer: string }>("paid", [
					{ signal: "invoice.paid", key: input.invoiceId },
				]);
				if (wake.kind !== "signal") throw new Error("Timed out");
				return { paidBy: wake.value.payer };
			},
		});

		const notified: string[] = [];
		const runtime = createRuntime({
			models,
			workflows: [billingWf],
			activities: {
				"billing.notify": async (payload: { readonly invoiceId: string }) => {
					notified.push(payload.invoiceId);
					return true;
				},
			},
		});

		try {
			const handle = await runtime.startWorkflow(billingWf, { invoiceId: "inv-9" }, { runId: "wf-inv-9" });
			expect(handle.created).toBe(true);
			const dup = await runtime.startWorkflow(billingWf, { invoiceId: "inv-9" }, { runId: "wf-inv-9" });
			expect(dup.created).toBe(false);

			const reacquired = runtime.workflow<{ readonly paidBy: string }>("wf-inv-9");
			await reacquired.signal("invoice.paid", "inv-9", { payer: "alice" });
			const outcome = await reacquired.result();
			expect(outcome).toEqual({ status: "completed", value: { paidBy: "alice" } });
			expect(notified).toEqual(["inv-9"]);
		} finally {
			await runtime.close();
		}
	});

	it("shares typed defineState across prompts, tools, hooks, forks, and conversations", async () => {
		expect(() => defineState({ namespace: "tome.bad", initial: () => ({}) })).toThrow(/reserved/);
		expect(() => defineState({ namespace: "tome", initial: () => ({}) })).toThrow(/reserved/);
		expect(() => defineState({ namespace: "__proto__", initial: () => ({}) })).toThrow(/reserved/);

		const Notes = defineState<{ readonly items: readonly string[] }>({
			namespace: "app.notes",
			initial: () => ({ items: [] }),
			forkPolicy: "asOf",
		});

		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		const seenInPrompt: string[][] = [];
		const seenInHook: string[][] = [];

		const addNote = defineTool({
			name: "add_note",
			description: "Append a note",
			parameters: Type.Object({ text: Type.String() }),
			replay: "safe",
			async execute({ text }, api) {
				const updated = await api.updateState(Notes, (curr) => ({ items: [...curr.items, text] }));
				return { output: [{ type: "text", text: `notes:${updated.items.length}` }] };
			},
		});

		const notesExt = defineExtension({
			name: "notes-ext",
			tools: [addNote],
			sections: [
				section("notes", async (input) => {
					const val = await input.readState(Notes);
					seenInPrompt.push([...val.items]);
					return val.items.length ? `Notes: ${val.items.join(", ")}` : undefined;
				}),
			],
			hooks: {
				async afterRun(_summary, api) {
					const val = await api.readState(Notes);
					seenInHook.push([...val.items]);
				},
			},
		});

		scripted.setResponses([
			fauxAssistantMessage(
				[
					fauxToolCall("add_note", { text: "first" }, { id: "n1" }),
					fauxToolCall("add_note", { text: "second" }, { id: "n2" }),
					fauxToolCall("add_note", { text: "third" }, { id: "n3" }),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Saved notes."),
		]);

		const store = await openNodeSqliteStore(":memory:");
		const runtime = createRuntime({ models, store, extensions: [notesExt], ownsStore: true });
		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id }, toolExecution: "parallel" },
			});
			expect(await conv.readState(Notes)).toEqual({ items: [] });

			const res = await conv.prompt("Add three notes in parallel");
			expect(res.submission.status).toBe("done");
			const saved = await conv.readState(Notes);
			expect([...saved.items].sort()).toEqual(["first", "second", "third"]);
			expect(seenInPrompt[0]).toEqual([]);
			expect([...(seenInPrompt[1] ?? [])].sort()).toEqual(["first", "second", "third"]);
			expect([...(seenInHook[0] ?? [])].sort()).toEqual(["first", "second", "third"]);

			const entries = (await conv.entries({}, 50)).items;
			const forkPoint = expectPresent(entries[entries.length - 1]).id;
			await conv.writeState(Notes, { items: ["first", "second", "third", "fourth"] });
			const forked = await conv.fork(forkPoint);
			expect([...(await forked.readState(Notes)).items].sort()).toEqual(["first", "second", "third"]);
		} finally {
			await runtime.close();
		}
	});

	it("returns paginated and incremental conversation snapshots compatible with ConversationTranscript", async () => {
		const scripted = fauxProvider();
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		scripted.setResponses([
			fauxAssistantMessage("Reply 1"),
			fauxAssistantMessage("Reply 2"),
			fauxAssistantMessage("Reply 3"),
		]);

		const runtime = createRuntime({ models });
		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			await conv.prompt("Turn 1");
			await conv.prompt("Turn 2");

			const initialSnap = await conv.snapshot({ limit: 2 });
			expect(initialSnap.entries).toHaveLength(2);
			expect(initialSnap.before).toBeDefined();
			expect(initialSnap.hasMore).toBe(false);
			expect(initialSnap.activeRun).toBeUndefined();
			expect(Object.keys(initialSnap.usage.models).length).toBeGreaterThan(0);

			const transcript = new ConversationTranscript((q, lim, ctx) => conv.entries(q, lim, undefined, ctx), {
				pageSize: 2,
			});
			const view1 = transcript.merge(initialSnap);
			expect(view1.items[0]?.kind).toBe("earlier");
			expect(view1.items.filter((i) => i.kind === "entry")).toHaveLength(2);

			const lastId = expectPresent(initialSnap.entries[initialSnap.entries.length - 1]).id;
			await conv.prompt("Turn 3");

			const pagedSnap = await conv.snapshot({ after: lastId, limit: 1 });
			expect(pagedSnap.entries).toHaveLength(1);
			expect(pagedSnap.hasMore).toBe(true);
			const incrementalSnap = await conv.snapshot({ after: lastId, limit: 10 });
			expect(incrementalSnap.before).toBe(lastId);
			expect(incrementalSnap.hasMore).toBe(false);
			expect(incrementalSnap.entries).toHaveLength(2);
			const view2 = transcript.merge(incrementalSnap);
			expect(view2.items.filter((i) => i.kind === "entry")).toHaveLength(4);
			expect(view2.items.some((i) => i.kind === "gap")).toBe(false);
			await expect(runtime.startWorkflow("tome.agentLoop", { conversationId: conv.id })).rejects.toThrow(
				/managed by Conversation/,
			);
			expect(() => runtime.workflow("   ")).toThrow(/non-empty/);
			expect(() => runtime.workflow("run:1:abc")).toThrow(/reserved/);
		} finally {
			await runtime.close();
		}
	});
});

it("rejects unnamed entries and returns a detached initial value if the store leaves state absent", async () => {
	expect(() => defineEntry("")).toThrow(/kind/);
	const store = new MemoryConversationStore();
	const runtime = createRuntime({ models: createModels(), store, ownsStore: true });
	const state = defineState({ namespace: "cache", initial: () => ({ items: ["first"] }) });
	try {
		const chat = await runtime.createConversation();
		store.updateState = async () => undefined;
		const result = await chat.updateState(state, () => ({ items: ["deferred"] }));
		expect(result.items).toEqual(["first"]);
		result.items.push("changed");
		expect(await chat.readState(state)).toEqual({ items: ["first"] });
	} finally {
		await runtime.close();
	}
});
