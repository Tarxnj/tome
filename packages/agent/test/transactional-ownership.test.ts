import type { WorkflowDefinition } from "@tome/core/engine";
import { expect, it } from "vitest";
import { InProcessEngine } from "../src/engine/in-process-engine.ts";
import { MemoryConversationStore } from "../src/store/memory-conversation-store.ts";

const waiting: WorkflowDefinition = {
	name: "waiting",
	async run(wf) {
		return wf.waitForSignal("hold", [{ signal: "release", key: "hold" }]);
	},
};
const request = (runId: string) => ({ runId, workflow: waiting.name, input: null, concurrencyKey: "shared" });

it("runs a turn alongside its owner staged in the same transaction and cancels them together", async () => {
	const store = new MemoryConversationStore();
	const engine = new InProcessEngine();
	engine.register({ workflows: [waiting], activities: {} });
	try {
		await store.transaction(async (tx) => {
			await engine.startRunInTransaction(tx, request("owner"));
			expect(await engine.canOwnConversation("owner", tx.scope)).toBe(true);
			expect(await engine.startRunForOwnerInTransaction(tx.scope, "owner", request("turn"))).toBe(true);
			expect(await engine.listRunRecords()).toEqual([]);
		});
		expect.soft(await engine.getRunRecord("turn")).toMatchObject({
			parentRunId: "owner",
			parentClosePolicy: "cancel",
			status: "running",
		});
		await engine.cancelRun("owner", "stopped");
		expect(await engine.getRun("turn")).toEqual({ status: "cancelled", reason: "stopped" });
	} finally {
		await engine.close();
		await store.close();
	}
});

it("links overlapping admissions to the owner being prepared and its ancestors", async () => {
	const store = new MemoryConversationStore();
	const engine = new InProcessEngine();
	engine.register({ workflows: [waiting], activities: {} });
	try {
		await store.transaction(async (tx) => {
			await Promise.all([
				engine.startRunInTransaction(tx, request("owner")),
				engine.startRunForOwnerInTransaction(tx.scope, "owner", request("turn")),
				engine.startRunForOwnerInTransaction(tx.scope, "turn", request("reply")),
			]);
		});
		expect(await engine.getRunRecord("reply")).toMatchObject({ parentRunId: "turn", status: "running" });
		await engine.cancelRun("owner", "stopped");
		expect(await engine.getRun("reply")).toEqual({ status: "cancelled", reason: "stopped" });
	} finally {
		await engine.close();
		await store.close();
	}
});

it("stops accepting a duplicate start as an owner after its settled record is evicted", async () => {
	const store = new MemoryConversationStore();
	const engine = new InProcessEngine({ maxSettledRuns: 0 });
	engine.register({ workflows: [waiting], activities: {} });
	try {
		await engine.startRun(request("owner"));
		await store.transaction(async (tx) => {
			expect((await engine.startRunInTransaction(tx, request("owner"))).created).toBe(false);
			await engine.cancelRun("owner");
			expect(await engine.getRun("owner")).toBeUndefined();
			expect(await engine.canOwnConversation("owner", tx.scope)).toBe(false);
		});
	} finally {
		await engine.close();
		await store.close();
	}
});

it("allows a start participant to admit a child in its owner's transaction", async () => {
	const store = new MemoryConversationStore();
	const engine = new InProcessEngine({
		terminalParticipants: [
			{
				async beforeStart({ runId }, scope) {
					if (runId !== "owner" || scope.kind !== "memory" || !scope.applicationScope) return;
					await engine.startRunForOwnerInTransaction(scope.applicationScope, runId, request("turn"));
				},
				beforeTerminal() {},
			},
		],
	});
	engine.register({ workflows: [waiting], activities: {} });
	try {
		await store.transaction((tx) => engine.startRunInTransaction(tx, request("owner")));
		expect(await engine.getRunRecord("turn")).toMatchObject({ parentRunId: "owner", status: "running" });
		await engine.cancelRun("owner", "stopped");
		expect(await engine.getRun("turn")).toEqual({ status: "cancelled", reason: "stopped" });
	} finally {
		await engine.close();
		await store.close();
	}
});

it("validates all admissions before applying any participant effects", async () => {
	const store = new MemoryConversationStore();
	const release = Promise.withResolvers<void>();
	const applied: string[] = [];
	const engine = new InProcessEngine({
		terminalParticipants: [
			{
				async beforeStart({ runId }, scope) {
					if (runId === "turn") await release.promise;
					if (scope.kind === "memory") scope.stage(() => applied.push(runId));
				},
				beforeTerminal() {},
			},
		],
	});
	engine.register({ workflows: [waiting], activities: {} });
	let turn: Promise<boolean> | undefined;
	try {
		await expect(
			store.transaction(async (tx) => {
				await engine.startRunInTransaction(tx, request("owner"));
				turn = engine.startRunForOwnerInTransaction(tx.scope, "owner", request("turn"));
			}),
		).rejects.toThrow(/pending/);
		expect(applied).toEqual([]);
		expect(await engine.listRunRecords()).toEqual([]);
	} finally {
		release.resolve();
		await turn?.catch(() => {});
		await engine.close();
		await store.close();
	}
});
