import { expectPresent } from "../../../test/expect-present.ts";
import { createModels, fauxAssistantMessage, fauxToolCall, Type } from "@tome/ai";
import { describe, expect, it } from "vitest";
import { createAgentActivities } from "../src/activities/index.ts";
import { createRuntime, defineExtension, defineTool, MemoryConversationStore, ToolResultEntry } from "../src/index.ts";

async function fixture(options: { replay?: "safe" | "unsafe"; park?: boolean } = {}) {
	let executions = 0;
	let afterTools = 0;
	let blocking = true;
	let entered = Promise.withResolvers<void>();
	const store = new MemoryConversationStore(),
		models = createModels();
	const tool = defineTool({
		name: "probe",
		description: "Harmless interrupted operation",
		parameters: Type.Object({}),
		replay: options.replay ?? "safe",
		async execute(_args, api) {
			executions++;
			api.output(`Attempt ${executions}`);
			api.details({ attempt: executions });
			entered.resolve();
			if (blocking)
				await new Promise<void>((_resolve, reject) =>
					api.signal.addEventListener("abort", () => reject(api.signal.reason), { once: true }),
				);
			return options.park && !api.wake
				? { kind: "sleep", until: 1 }
				: { output: [{ type: "text", text: "completed" }] };
		},
	});
	const runtime = createRuntime({
		models,
		store,
		extensions: [
			defineExtension({
				name: "probe",
				tools: [tool],
				hooks: {
					afterTool() {
						afterTools++;
					},
				},
			}),
		],
	});
	const conversation = await runtime.createConversation();
	const [assistant] = await store.appendEntries(conversation.id, [
		{
			kind: "tome.assistant",
			model: [fauxAssistantMessage([fauxToolCall("probe", {}, { id: "call" })], { stopReason: "toolUse" })],
		},
	]);
	const { activities, close } = createAgentActivities({
		store,
		stream: runtime.stream,
		models: () => models,
		registry: runtime.registry,
	});
	const invoke = (reclaims?: number, maxReclaims = 2, round = 0, signal = new AbortController().signal) => {
		const context = {
			runId: "run",
			stepKey: `turn:0:tool:call:exec:${round}`,
			attempt: 1,
			signal,
			...(reclaims === undefined ? {} : { recovery: { reclaims, maxReclaims } }),
		};
		return activities["tool.exec"](
			{
				conversationId: conversation.id,
				assistantEntryId: expectPresent(assistant).id,
				callId: "call",
				args: {},
				...(round ? { wake: { kind: "timeout" as const } } : {}),
			},
			context,
		);
	};
	return {
		invoke,
		async restoreStart(marker: "started" | "recovery") {
			const key = `tool-${marker}:run:turn:0:tool:call:exec:0`;
			await store.putMemo(key, marker === "started" ? true : { reclaims: 2 });
		},
		get executions() {
			return executions;
		},
		get afterTools() {
			return afterTools;
		},
		complete() {
			blocking = false;
		},
		async interrupt(reclaims?: number, maxReclaims = 2) {
			entered = Promise.withResolvers<void>();
			const controller = new AbortController(),
				pending = invoke(reclaims, maxReclaims, 0, controller.signal);
			await entered.promise;
			controller.abort(new Error("fixture interruption"));
			await expect(pending).rejects.toThrow("fixture interruption");
		},
		async results() {
			return (await store.scanEntries({ conversationId: conversation.id }, 20)).items.filter(ToolResultEntry.is);
		},
		async close() {
			await close();
			await runtime.close();
			await store.close();
		},
	};
}

describe("Tool interruption budgets", () => {
	it.each([
		["started", "safe", "interrupted"],
		["recovery", "unsafe", "interrupted"],
		["recovery", "safe", "restart_limit"],
	] as const)("honors a previous %s record when reopened as %s", async (marker, replay, code) => {
		const harness = await fixture({ replay });
		try {
			await harness.restoreStart(marker);
			harness.complete();
			await harness.invoke(4, 2);
			expect(harness.executions).toBe(0);
			expect((await harness.results())[0]?.data?.diagnostics).toEqual([expect.objectContaining({ code })]);
		} finally {
			await harness.close();
		}
	});

	it("ends a repeatedly interrupted safe call at the tool boundary without re-entering hooks", async () => {
		const harness = await fixture();
		try {
			await harness.interrupt(0);
			await harness.interrupt(1);
			harness.complete();
			await harness.invoke(2);
			expect(harness.executions).toBe(2);
			expect(harness.afterTools).toBe(0);
			expect((await harness.results())[0]?.data?.diagnostics).toEqual([
				expect.objectContaining({ severity: "error", code: "restart_limit" }),
			]);
			expect((await harness.results())[0]?.model).toMatchObject([
				{
					isError: true,
					content: [{ text: "Attempt 2" }, { text: expect.stringContaining("interrupted") }],
					details: { partialOutput: "Attempt 2", toolDetails: { attempt: 2 } },
				},
			]);
			await harness.invoke(3);
			expect(await harness.results()).toHaveLength(1);
		} finally {
			await harness.close();
		}
	});

	it("does not charge graceful reopen or a committed park against the next execution round", async () => {
		const harness = await fixture({ park: true });
		try {
			await harness.interrupt(0);
			harness.complete();
			expect((await harness.invoke(0)).kind).toBe("park_sleep");
			expect((await harness.invoke(2, 2, 1)).kind).toBe("done");
			expect(harness.executions).toBe(3);
			expect((await harness.results())[0]?.data?.diagnostics).toEqual([]);
		} finally {
			await harness.close();
		}
	});

	it("keeps unsafe interruption recovery and committed results authoritative", async () => {
		const unsafe = await fixture({ replay: "unsafe" });
		try {
			await unsafe.interrupt(0);
			unsafe.complete();
			await unsafe.invoke(2);
			expect(unsafe.executions).toBe(1);
			expect((await unsafe.results())[0]?.data?.diagnostics).toEqual([
				expect.objectContaining({ code: "interrupted" }),
			]);
		} finally {
			await unsafe.close();
		}
		const completed = await fixture();
		try {
			completed.complete();
			await completed.invoke(0);
			await completed.invoke(100);
			expect(completed.executions).toBe(1);
			expect(await completed.results()).toHaveLength(1);
		} finally {
			await completed.close();
		}
	});

	it.each([undefined, Infinity])("preserves adapters without a finite recovery budget: %s", async (limit) => {
		const harness = await fixture();
		try {
			await harness.interrupt(limit === undefined ? undefined : 0, limit);
			await harness.interrupt(limit === undefined ? undefined : 20, limit);
			harness.complete();
			await harness.invoke(limit === undefined ? undefined : 50, limit);
			expect(harness.executions).toBe(3);
			expect((await harness.results())[0]?.data?.diagnostics).toEqual([]);
		} finally {
			await harness.close();
		}
	});

	it("always allows the first invocation when the operator ceiling is zero", async () => {
		const harness = await fixture();
		try {
			harness.complete();
			await harness.invoke(0, 0);
			expect(harness.executions).toBe(1);
		} finally {
			await harness.close();
		}
	});

	it("does not charge interruptions that happened before this execution started", async () => {
		const harness = await fixture();
		try {
			await harness.interrupt(3, 5);
			harness.complete();
			await harness.invoke(4, 5);
			expect(harness.executions).toBe(2);
			expect((await harness.results())[0]?.data?.diagnostics).toEqual([]);
		} finally {
			await harness.close();
		}
	});
});
