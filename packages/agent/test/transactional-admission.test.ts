import { expectPresent } from "../../../test/expect-present.ts";
import { useApplicationTransactionScope, type ApplicationTransactionScope } from "@tome/core/engine";
import { Type } from "typebox";
import { describe, expect, it } from "vitest";
import { createDocuments, defineDocument, documentLifecycle } from "../src/documents/index.ts";
import { InProcessEngine } from "../src/engine/in-process-engine.ts";
import { MemoryConversationStore } from "../src/store/memory-conversation-store.ts";

const hostDocument = defineDocument({
	name: "host-counter",
	scope: "session",
	schema: Type.Object({ value: Type.Number() }),
	initial: () => ({ value: 0 }),
});
const taskDocument = defineDocument({
	name: "task-counter",
	scope: "task",
	schema: Type.Object({ value: Type.Number() }),
	initial: () => ({ value: 0 }),
});

async function setup(options: { failStart?: boolean } = {}) {
	const store = new MemoryConversationStore();
	const conversation = await store.createConversation({});
	const acceptedStarts: string[] = [];
	const effects: unknown[] = [];
	const gate = Promise.withResolvers<void>();
	const engine = new InProcessEngine({
		terminalParticipants: [
			documentLifecycle(store),
			{
				beforeStart(transition, scope) {
					if (options.failStart) throw new Error("start hook rejected");
					if (scope.kind !== "memory") throw new Error("Expected memory");
					scope.stage(() => acceptedStarts.push(transition.runId));
				},
				beforeTerminal() {},
			},
		],
	});
	engine.register({
		workflows: [
			{
				name: "custom.atomic",
				async run(wf) {
					return wf.step("effect", "effect", null);
				},
			},
		],
		activities: {
			async effect() {
				effects.push(await store.getState(conversation.id, "host"));
				await gate.promise;
				return "done";
			},
		},
	});
	return {
		store,
		engine,
		acceptedStarts,
		effects,
		conversationId: conversation.id,
		async close() {
			gate.resolve();
			await engine.close();
			await store.close();
		},
	};
}

describe("in-process transaction-bound workflow admission", () => {
	it("stages a step's effects on the engine that owns the transaction", async () => {
		const engine = new InProcessEngine();
		const applied: string[] = [];
		engine.register({
			workflows: [
				{
					name: "record",
					async run(wf) {
						return wf.step("save", "record", null);
					},
				},
			],
			activities: {
				async record(_input, activity) {
					if (!activity.commit) throw new Error("Missing step transaction");
					return activity.commit(async (tx) => {
						if (tx.kind !== "memory" || !tx.scope) throw new Error("Expected memory transaction");
						const scope = useApplicationTransactionScope(tx.scope);
						expect(scope.owner).toBe(engine);
						scope.stage(() => applied.push(activity.runId));
						expect(applied).toEqual([]);
						return "saved";
					});
				},
			},
		});
		try {
			await engine.startRun({ runId: "one", workflow: "record", input: null });
			expect(await engine.waitForRun("one")).toMatchObject({ status: "completed", value: "saved" });
			expect(applied).toEqual(["one"]);
		} finally {
			await engine.close();
		}
	});

	it("commits the same identity the admission participant accepted if the caller reuses the options", async () => {
		const fixture = await setup();
		const { store, engine, acceptedStarts } = fixture;
		try {
			const request = { workflow: "custom.atomic", runId: "first", input: null };
			await store.transaction(async (tx) => {
				const start = engine.startRunInTransaction(tx, request);
				request.runId = "second";
				expect(await start).toEqual({ runId: "first", created: true });
			});
			expect(acceptedStarts).toEqual(["first"]);
			expect(await engine.getRun("first")).toBeDefined();
			expect(await engine.getRun("second")).toBeUndefined();
		} finally {
			await fixture.close();
		}
	});

	it("publishes a run, application state and host/task documents only after commit", async () => {
		const fixture = await setup();
		const { store, engine, conversationId, effects, acceptedStarts } = fixture;
		let changes = 0;
		engine.subscribeChanges(() => changes++);
		try {
			await store.transaction(async (tx) => {
				await tx.store.putState(conversationId, "host", { accepted: true });
				const host = await tx.documents.acquire(hostDocument, { sessionId: "app" });
				await tx.documents.write(host, { value: 7 });
				expect(
					await engine.startRunInTransaction(tx, { runId: "atomic", workflow: "custom.atomic", input: null }),
				).toEqual({ runId: "atomic", created: true });
				const task = await tx.documents.acquire(taskDocument, { runId: "atomic" });
				await tx.documents.write(task, { value: 9 });
				await new Promise((resolve) => setTimeout(resolve, 10));
				expect(await engine.getRun("atomic")).toBeUndefined();
				expect(changes).toBe(0);
				expect(effects).toEqual([]);
				expect(acceptedStarts).toEqual([]);
			});
			expect(await engine.getRun("atomic")).toEqual({ status: "running" });
			expect(await store.getState(conversationId, "host")).toEqual({ accepted: true });
			const documents = createDocuments(store);
			expect(await documents.read(expectPresent(await documents.open(hostDocument, { sessionId: "app" })))).toEqual({
				value: 7,
			});
			expect(await documents.read(expectPresent(await documents.open(taskDocument, { runId: "atomic" })))).toEqual({
				value: 9,
			});
			expect(acceptedStarts).toEqual(["atomic"]);
			expect(effects).toEqual([{ accepted: true }]);
		} finally {
			await fixture.close();
		}
	});

	it("rolls back every mixed write without a live row, lifecycle effect, queued run or consumed ID", async () => {
		const fixture = await setup();
		const { store, engine, conversationId, effects, acceptedStarts } = fixture;
		try {
			await expect(
				store.transaction(async (tx) => {
					await tx.store.putState(conversationId, "host", true);
					await tx.documents.acquire(hostDocument, { sessionId: "discarded" });
					await engine.startRunInTransaction(tx, {
						runId: "rollback",
						workflow: "custom.atomic",
						concurrencyKey: "shared",
						input: null,
					});
					await tx.documents.acquire(taskDocument, { runId: "rollback" });
					throw new Error("abort mixed writes");
				}),
			).rejects.toThrow("abort mixed writes");
			expect(await engine.getRun("rollback")).toBeUndefined();
			expect(await store.getState(conversationId, "host")).toBeUndefined();
			expect(await store.documents.scan()).toEqual([]);
			expect(effects).toEqual([]);
			expect(acceptedStarts).toEqual([]);
			await store.transaction(async (tx) => {
				expect(
					(
						await engine.startRunInTransaction(tx, {
							runId: "rollback",
							workflow: "custom.atomic",
							concurrencyKey: "shared",
							input: null,
						})
					).created,
				).toBe(true);
			});
			expect(acceptedStarts).toEqual(["rollback"]);
		} finally {
			await fixture.close();
		}
	});

	it("cleans up a partially applied admission when a later staged write fails", async () => {
		const fixture = await setup();
		try {
			await expect(
				fixture.store.transaction(async (tx) => {
					await tx.store.putState(fixture.conversationId, "host", true);
					await engineAdmission(fixture.engine, tx, "partial");
					useApplicationTransactionScope(tx.scope).stage(() => {
						throw new Error("apply failed");
					});
				}),
			).rejects.toThrow("apply failed");
			expect(await fixture.engine.getRun("partial")).toBeUndefined();
			expect(await fixture.store.getState(fixture.conversationId, "host")).toBeUndefined();
			expect(await fixture.store.documents.scan()).toEqual([]);
			expect(fixture.effects).toEqual([]);
		} finally {
			await fixture.close();
		}
	});

	it("rejects the whole transaction after a caught hook failure", async () => {
		const fixture = await setup({ failStart: true });
		try {
			await expect(
				fixture.store.transaction(async (tx) => {
					await tx.store.putState(fixture.conversationId, "host", true);
					await expect(engineAdmission(fixture.engine, tx, "failed")).rejects.toThrow("start hook rejected");
				}),
			).rejects.toThrow("start hook rejected");
			expect(await fixture.engine.getRun("failed")).toBeUndefined();
			expect(await fixture.store.getState(fixture.conversationId, "host")).toBeUndefined();
			expect(await fixture.store.documents.scan()).toEqual([]);
		} finally {
			await fixture.close();
		}
	});

	it("deduplicates concurrent starts inside one transaction and existing committed IDs", async () => {
		const fixture = await setup();
		try {
			await fixture.store.transaction(async (tx) => {
				expect(
					await Promise.all([
						engineAdmission(fixture.engine, tx, "same"),
						engineAdmission(fixture.engine, tx, "same"),
					]),
				).toEqual([
					{ runId: "same", created: true },
					{ runId: "same", created: false },
				]);
			});
			await fixture.store.transaction(async (tx) => {
				expect((await engineAdmission(fixture.engine, tx, "same")).created).toBe(false);
			});
			expect(fixture.acceptedStarts).toEqual(["same"]);
		} finally {
			await fixture.close();
		}
	});

	it("rejects a new-ID race with ordinary start instead of committing a false success", async () => {
		const fixture = await setup();
		try {
			await expect(
				fixture.store.transaction(async (tx) => {
					await tx.store.putState(fixture.conversationId, "host", "discarded");
					await engineAdmission(fixture.engine, tx, "raced");
					await tx.documents.acquire(taskDocument, { runId: "raced" });
					expect(
						(await fixture.engine.startRun({ runId: "raced", workflow: "custom.atomic", input: null })).created,
					).toBe(true);
				}),
			).rejects.toThrow(/claimed|collision/);
			expect(await fixture.store.getState(fixture.conversationId, "host")).toBeUndefined();
			expect(await fixture.store.documents.scan()).toEqual([]);
			expect(await fixture.engine.getRun("raced")).toEqual({ status: "running" });
			expect(fixture.acceptedStarts).toEqual(["raced"]);
		} finally {
			await fixture.close();
		}
	});

	it("rejects an escaped scope and an engine closed before commit", async () => {
		const fixture = await setup();
		let escaped: { readonly scope: ApplicationTransactionScope } | undefined;
		try {
			await fixture.store.transaction(async (tx) => {
				escaped = tx;
			});
			await expect(engineAdmission(fixture.engine, expectPresent(escaped), "stale")).rejects.toThrow(
				"no longer active",
			);
			await expect(
				fixture.store.transaction(async (tx) => {
					await tx.store.putState(fixture.conversationId, "host", true);
					await engineAdmission(fixture.engine, tx, "closing");
					await fixture.engine.close();
				}),
			).rejects.toThrow("Engine is closed");
			expect(await fixture.store.getState(fixture.conversationId, "host")).toBeUndefined();
			expect(await fixture.engine.getRun("closing")).toBeUndefined();
			expect(fixture.effects).toEqual([]);
		} finally {
			await fixture.close();
		}
	});
});

function engineAdmission(
	engine: InProcessEngine,
	transaction: { readonly scope: ApplicationTransactionScope },
	runId: string,
) {
	return engine.startRunInTransaction(transaction, { runId, workflow: "custom.atomic", input: null });
}

it("rolls back rather than attach a transaction's child to an owner that has finished", async () => {
	const store = new MemoryConversationStore();
	const engine = new InProcessEngine();
	const ready = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	try {
		engine.register({
			workflows: [
				{
					name: "hold",
					async run() {
						ready.resolve();
						await finish.promise;
						return true;
					},
				},
			],
			activities: {},
		});
		await engine.startRun({ workflow: "hold", runId: "owner", input: null });
		await ready.promise;
		const child = { workflow: "hold", runId: "next", input: null };
		await expect(
			store.transaction(async (tx) => {
				await engine.startRunForOwnerInTransaction(tx.scope, "owner", child);
				finish.resolve();
				await engine.waitForRun("owner");
			}),
		).rejects.toThrow(/owner settled during admission/);
		expect(await engine.getRun("next")).toBeUndefined();
		await store.transaction(async (tx) => {
			expect(await engine.startRunForOwnerInTransaction(tx.scope, "owner", child)).toBe(true);
		});
		expect(await engine.waitForRun("next")).toEqual({ status: "completed", value: true });
		expect((await engine.getRunRecord("next"))?.parentRunId).toBeUndefined();
	} finally {
		finish.resolve();
		await engine.close();
		await store.close();
	}
});
