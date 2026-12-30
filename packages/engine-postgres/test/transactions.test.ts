import { assertPresent, expectCapability, expectPresent } from "../../../test/expect-present.ts";
import { createDocuments, defineDocument, documentLifecycle, type ConversationTransaction } from "@tome/agent";
import { BACKGROUND_CONTEXT } from "@tome/kit/context";
import { PGlite } from "@electric-sql/pglite";
import { Type } from "typebox";
import { expect, it } from "vitest";
import { PostgresConversationStore, PostgresDurableEngine, fromPglite } from "../src/index.ts";

const count = defineDocument({
	name: "count",
	scope: "conversation",
	history: "rewindable",
	schema: Type.Integer(),
	initial: () => 0,
});
const run = { runId: "work", workflow: "test", input: null };

it("atomically commits a document, history and owned admission and fences foreign or expired scopes", async () => {
	const db = fromPglite(new PGlite(), { ownsClient: true });
	const store = await PostgresConversationStore.open(db);
	const engine = await PostgresDurableEngine.open(db, { worker: false });
	engine.register({
		workflows: [
			{
				name: "test",
				async run() {
					return null;
				},
			},
		],
		activities: {},
	});
	try {
		const { id } = await store.createConversation();
		const docs = createDocuments(store);
		const handle = await docs.acquire(count, { conversationId: id });
		const source = store.observationSource(async (view) => expectPresent(view.documents).snapshot(handle.identity));
		const read = () => source.read(BACKGROUND_CONTEXT);
		const before = await read();
		let events = 0;
		store.subscribeCommits(() => events++);
		let past: ConversationTransaction | undefined;
		await expect(
			store.transaction(async (tx) => {
				past = tx;
				await tx.documents.write(handle, 1);
				await engine.startRunInTransaction(tx, run);
				await tx.store.appendEntries(id, [{ kind: "notice" }]);
				throw new Error("rollback");
			}),
		).rejects.toThrow("rollback");
		expect(events).toBe(0);
		expect(await engine.getRun(run.runId)).toBeUndefined();
		expect(await store.latestEntryId(id)).toBeUndefined();
		expect(await read()).toEqual(before);
		assertPresent(past);
		await expect(engine.startRunInTransaction(past, run)).rejects.toThrow("active");
		await expect(past.documents.read(handle)).rejects.toThrow("active");
		await expect(
			store.transaction(async (tx) => {
				await tx.documents.write(handle, 5);
				await engine.startRunInTransaction(tx, { ...run, workflow: "missing" }).catch(() => {});
			}),
		).rejects.toThrow("Unknown workflow");
		expect(await docs.read(handle)).toBe(0);
		const entry = await store.transaction(async (tx) => {
			await tx.documents.write(handle, 2);
			await tx.documents.write(handle, 3);
			const [row] = await tx.store.appendEntries(id, [{ kind: "notice" }]);
			expect(expectPresent(row).seq).toBe(tx.sequence);
			expect((await engine.startRunInTransaction(tx, run)).created).toBe(true);
			expect(await engine.canOwnConversation(run.runId, tx.scope)).toBe(true);
			expect(await engine.startRunForOwnerInTransaction(tx.scope, run.runId, { ...run, runId: "nested" })).toBe(
				true,
			);
			expect(events).toBe(0);
			return expectPresent(row);
		});
		expect(events).toBe(1);
		expect((await read()).value).toMatchObject({ value: 3, sequence: entry.seq });
		expect(await engine.getRun("nested")).toEqual({ status: "running" });
		await docs.write(handle, 4);
		const fork = await store.forkConversation(id, entry.id);
		expect(await docs.read(expectPresent(await docs.open(count, { conversationId: fork.id })))).toBe(3);
		expect(await docs.read(handle)).toBe(4);
		const second = await PostgresConversationStore.open({ ...db, transaction: db.transaction.bind(db) });
		await expect(second.transaction((tx) => engine.startRunInTransaction(tx, run))).rejects.toThrow(
			"same PostgreSQL",
		);
	} finally {
		await engine.close();
		await db.close();
	}
}, 30000);

it("joins the journal commit, rolls back a failed step and retires task documents", async () => {
	const db = fromPglite(new PGlite(), { ownsClient: true });
	const store = await PostgresConversationStore.open(db);
	const engine = await PostgresDurableEngine.open(db, {
		pollIntervalMs: 10,
		terminalParticipants: [documentLifecycle(store)],
	});
	const docs = createDocuments(store);
	const task = defineDocument({ name: "temporary", scope: "task", schema: Type.Integer(), initial: () => 0 });
	const handle = await docs.acquire(count, { conversationId: (await store.createConversation()).id });
	engine.register({
		workflows: [
			{
				name: "test",
				async run(wf, input) {
					return wf.step("store", "record", input);
				},
			},
		],
		activities: {
			record: async (input, ctx) => {
				await docs.acquire(task, { runId: ctx.runId });
				await expectCapability(ctx, "commit").commit(async (step) => {
					const tx = await store.joinTransaction(step);
					await tx.documents.write(handle, input === null ? 2 : 3);
					if (input !== null) throw new Error("bad write");
					return 42;
				});
				throw new Error("after commit");
			},
		},
	});
	try {
		await engine.startRun(run);
		expect(await engine.waitForRun(run.runId)).toEqual({ status: "completed", value: 42 });
		expect(await docs.open(task, { runId: run.runId })).toBeUndefined();
		await expect(docs.acquire(task, { runId: run.runId })).rejects.toThrow("not live");
		await engine.startRun({ ...run, runId: "bad", input: 1 });
		expect((await engine.waitForRun("bad")).status).toBe("failed");
		expect(await docs.read(handle)).toBe(2);
	} finally {
		await engine.close();
		await db.close();
	}
}, 30000);

it("separates an activity wait from child cancellation and keeps the first committed result", async () => {
	const db = fromPglite(new PGlite(), { ownsClient: true });
	const engine = await PostgresDurableEngine.open(db, { pollIntervalMs: 10, notifyChannel: false });
	const childSpec = { workflow: "hold", input: null } as const;
	let waitFailure: unknown;
	let doubleCommit: unknown;
	let repeated = false;
	let beforeCancel: string | undefined;
	engine.register({
		workflows: [
			{
				name: "hold",
				async run(wf) {
					await wf.waitForSignal("gate", [{ signal: "release", key: "key" }]);
					return "released";
				},
			},
			{
				name: "supervisor",
				async run(wf) {
					const child = await wf.startChild("first", { ...childSpec, runId: "direct" });
					await child.cancel("withdrawn");
					const outcome = await child.result();
					if (outcome.status !== "cancelled") throw new Error("Expected cancellation");
					return wf.nonCancellable(() => wf.step("dispatch", "dispatch", null));
				},
			},
		],
		activities: {
			async dispatch(_, ctx) {
				const child = await expectCapability(ctx, "startChild").startChild("next", {
					...childSpec,
					runId: "delegated",
				});
				const waiting = child.result().catch((error: unknown) => {
					waitFailure = error;
				});
				expectCapability(child, "handoff").handoff();
				await waiting;
				beforeCancel = (await engine.getRun("delegated"))?.status;
				await child.cancel("withdrawn");
				const writer = expectCapability(ctx, "commit");
				await writer.commit(async () => 42);
				try {
					await writer.commit(async () => {
						repeated = true;
						return 43;
					});
				} catch (error) {
					doubleCommit = error;
				}
				return 0;
			},
		},
	});
	try {
		await engine.startRun({ runId: "parent", workflow: "supervisor", input: null });
		const deadline = AbortSignal.timeout(10000);
		expect(await engine.waitForRun("parent", deadline)).toEqual({ status: "completed", value: 42 });
		expect(waitFailure).toMatchObject({ name: "AbortError" });
		expect(beforeCancel).toBe("running");
		expect(doubleCommit).toMatchObject({ message: expect.stringContaining("cannot commit twice") });
		expect(repeated).toBe(false);
		for (const id of ["direct", "delegated"]) {
			expect(await engine.waitForRun(id, deadline)).toMatchObject({ status: "cancelled", reason: "withdrawn" });
		}
	} finally {
		await engine.close();
		await db.close();
	}
}, 30000);

it("replays an activity failure without retrying its side effect when the workflow resumes", async () => {
	const db = fromPglite(new PGlite(), { ownsClient: true });
	let now = 1000;
	const pause = 100;
	const engine = await PostgresDurableEngine.open(db, {
		now: () => now,
		notifyChannel: false,
		missingCodePolicy: "fail",
	});
	const attempts: string[] = [];
	const refusal = "RangeError/REFUSED: delivery refused";
	const failures: string[] = [];
	engine.register({
		workflows: [
			{
				name: "recover",
				async run(wf, input) {
					if (input === "unknown") return wf.step("send", "missing", null);
					try {
						await wf.step("send", "send", null);
					} catch (error) {
						failures.push(
							error instanceof Error && "code" in error
								? `${error.name}/${error.code}: ${error.message}`
								: String(error),
						);
					}
					await wf.sleepUntil("pause", (await wf.now("start")) + pause);
					if (input === "renamed") return wf.step("send", "renamed", null);
					return "handled";
				},
			},
		],
		activities: {
			async send(_, ctx) {
				attempts.push(ctx.runId);
				throw Object.assign(new RangeError("delivery refused"), { code: "REFUSED" });
			},
		},
	});
	try {
		for (const id of ["normal", "renamed", "unknown"]) {
			failures.length = 0;
			await engine.startRun({ runId: id, workflow: "recover", input: id });
			if (id !== "unknown") {
				const wakeAt = now + pause;
				await expect
					.poll(() => engine.getRunRecord(id), { timeout: 10000 })
					.toMatchObject({ status: "suspended", wakeAt });
				expect(failures).toEqual([refusal]);
				now = wakeAt;
				await engine.drive();
			}
			const result = await engine.waitForRun(id, AbortSignal.timeout(10000));
			if (id === "normal") expect(result).toEqual({ status: "completed", value: "handled" });
			else
				expect(result).toMatchObject({
					status: "failed",
					error: { message: expect.stringContaining(id === "renamed" ? "Replay mismatch" : "Unknown activity") },
				});
			expect(failures).toEqual(id === "unknown" ? [] : [refusal, refusal]);
		}
		expect(attempts).toEqual(["normal", "renamed"]);
	} finally {
		await engine.close();
		await db.close();
	}
}, 30000);
