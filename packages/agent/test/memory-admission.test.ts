import type { RunStartTransition, WorkflowDefinition } from "@tome/core/engine";
import { describe, expect, it } from "vitest";
import { InProcessEngine } from "../src/engine/in-process-engine.ts";
import { ReplayTestEngine } from "../src/engine/replay-test-engine.ts";
import { MemoryConversationStore } from "../src/store/memory-conversation-store.ts";

const identify: WorkflowDefinition = { name: "identify", run: async (wf) => wf.runId };

function request(id: string) {
	const ids = [id];
	const workflows = [identify.name];
	return {
		get runId() {
			return ids.pop() ?? "changed";
		},
		get workflow() {
			return workflows.pop() ?? "other";
		},
		input: null,
	};
}

const engines = [
	{ name: "memory", Engine: InProcessEngine },
	{ name: "replay", Engine: ReplayTestEngine },
];
describe.each(engines)("$name admission", ({ Engine }) => {
	it("executes the run under the ID returned to the caller", async () => {
		const engine = new Engine();
		engine.register({ workflows: [identify], activities: {} });
		try {
			const started = await engine.startRun(request("original"));
			expect(started.runId).toBe("original");
			expect(await engine.waitForRun(started.runId)).toEqual({ status: "completed", value: "original" });
		} finally {
			await engine.close();
		}
	});

	it("starts the child whose ID passed the ancestry check", async () => {
		const engine = new Engine();
		const parent: WorkflowDefinition = {
			name: "parent",
			async run(wf) {
				const child = await wf.startChild("spawn", request("child"));
				return child.runId;
			},
		};
		engine.register({ workflows: [identify, parent], activities: {} });
		try {
			await engine.startRun({ runId: "owner", workflow: parent.name, input: null });
			expect(await engine.waitForRun("owner")).toEqual({ status: "completed", value: "child" });
			expect(await engine.getRunRecord("child")).toMatchObject({ parentRunId: "owner" });
		} finally {
			await engine.close();
		}
	});

	it("rejects an invalid child close policy without creating the child", async () => {
		const engine = new Engine();
		const parent: WorkflowDefinition = {
			name: "parent",
			async run(wf) {
				const child = { workflow: identify.name, input: null, runId: "child" };
				Reflect.set(child, "parentClosePolicy", "detached");
				await wf.startChild("spawn", child);
				return null;
			},
		};
		engine.register({ workflows: [identify, parent], activities: {} });
		try {
			await engine.startRun({ runId: "owner", workflow: parent.name, input: null });
			expect(await engine.waitForRun("owner")).toMatchObject({ status: "failed", error: { name: "TypeError" } });
			expect(await engine.getRunRecord("child")).toBeUndefined();
		} finally {
			await engine.close();
		}
	});

	it("delivers a signal to the address chosen before payload validation", async () => {
		const engine = new Engine();
		const message = { runId: "run", signal: "answer", key: "first", payload: "value" };
		const listen: WorkflowDefinition = {
			name: "listen",
			signals: [
				{
					name: "answer",
					parse() {
						message.key = "second";
						return "validated";
					},
				},
			],
			async run(wf) {
				return wf.waitForSignal("listen", [
					{ signal: "answer", key: "first" },
					{ signal: "answer", key: "second" },
				]);
			},
		};
		engine.register({ workflows: [listen], activities: {} });
		try {
			await engine.startRun({ runId: "run", workflow: listen.name, input: null });
			expect(await engine.sendSignal(message)).toBe("delivered");
			expect(await engine.waitForRun("run")).toMatchObject({
				status: "completed",
				value: { key: "first", value: "validated" },
			});
		} finally {
			await engine.close();
		}
	});

	it("rejects unaddressable signals before they enter the buffer", async () => {
		const engine = new Engine();
		const listen: WorkflowDefinition = {
			name: "listen",
			run: (wf) => wf.waitForSignal("hold", [{ signal: "answer", key: "one" }]),
		};
		engine.register({ workflows: [listen], activities: {} });
		try {
			await engine.startRun({ runId: "run", workflow: listen.name, input: null });
			await expect(engine.sendSignal({ runId: "run", signal: "answer", key: "", payload: null })).rejects.toThrow(
				TypeError,
			);
		} finally {
			await engine.close();
		}
	});
});

it("uses the same run and workflow IDs for a transaction's participant and its execution", async () => {
	const store = new MemoryConversationStore();
	const starts: RunStartTransition[] = [];
	const engine = new InProcessEngine({
		terminalParticipants: [
			{
				beforeStart(transition) {
					starts.push(transition);
				},
				beforeTerminal() {},
			},
		],
	});
	engine.register({ workflows: [identify], activities: {} });
	try {
		const started = await store.transaction((tx) => engine.startRunInTransaction(tx, request("original")));
		expect.soft(starts).toEqual([{ runId: "original", workflow: "identify" }]);
		expect.soft(started).toEqual({ created: true, runId: "original" });
		expect(await engine.waitForRun(started.runId)).toEqual({ status: "completed", value: "original" });
	} finally {
		await engine.close();
		await store.close();
	}
});
