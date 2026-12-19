import { expectCapability } from "../../../test/expect-present.ts";
import { BACKGROUND_CONTEXT } from "@tome/core/context";
import { Type } from "typebox";
import { describe, it, expect, vi } from "vitest";
import { InProcessEngine } from "../src/engine/in-process-engine.ts";
import { ReplayTestEngine } from "../src/engine/replay-test-engine.ts";
import { defineSignal } from "../src/engine/signal-definitions.ts";

const finished = defineSignal({ name: "finished", schema: Type.String({ minLength: 1 }) });
const engines = [
	{ name: "memory", Engine: InProcessEngine },
	{ name: "replay", Engine: ReplayTestEngine },
];

describe.each(engines)("$name project supervision", ({ Engine }) => {
	it("keeps the submitted run ID and input together while an admission hook waits", async () => {
		const entered = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const staged: string[] = [];
		const engine = new Engine({
			terminalParticipants: [
				{
					async beforeStart(event, scope) {
						if (scope.kind !== "memory") throw new Error("Expected memory staging");
						scope.stage(() => staged.push(event.runId));
						entered.resolve();
						await release.promise;
					},
					beforeTerminal() {},
				},
			],
		});
		try {
			engine.register({
				workflows: [
					{
						name: "edit",
						async run(ctx, input) {
							return { id: ctx.runId, input };
						},
					},
				],
				activities: {},
			});
			const options = { runId: "first", workflow: "edit", input: { text: "draft" } };
			const first = engine.startRun(options);
			await entered.promise;
			options.runId = "second";
			options.input.text = "revised";
			release.resolve();
			expect(await first).toEqual({ created: true, runId: "first" });
			expect(await engine.waitForRun("first", AbortSignal.timeout(2000))).toEqual({
				status: "completed",
				value: { id: "first", input: { text: "draft" } },
			});
			expect(await engine.startRun(options)).toEqual({ created: true, runId: "second" });
			expect(staged).toEqual(["first", "second"]);
		} finally {
			release.resolve();
			await engine.close();
		}
	});

	it("retries a rejected start once for concurrent callers using the original queued input", async () => {
		const entered = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		let attempts = 0;
		const engine = new Engine({
			terminalParticipants: [
				{
					async beforeStart() {
						if (++attempts > 1) return;
						entered.resolve();
						await release.promise;
						throw new Error("Start rejected");
					},
					beforeTerminal() {},
				},
			],
		});
		try {
			engine.register({
				workflows: [
					{
						name: "edit",
						async run(_ctx, input) {
							return input;
						},
					},
				],
				activities: {},
			});
			const request = { runId: "shared", workflow: "edit", input: { text: "queued" } };
			const first = engine.startRun(request);
			await entered.promise;
			const retry = engine.startRun(request);
			const duplicate = engine.startRun(request);
			request.input.text = "different";
			release.resolve();
			await expect(first).rejects.toThrow("Start rejected");
			expect(await retry).toEqual({ runId: "shared", created: true });
			expect(await duplicate).toEqual({ runId: "shared", created: false });
			expect(await engine.waitForRun("shared", AbortSignal.timeout(2000))).toEqual({
				status: "completed",
				value: { text: "queued" },
			});
			expect(attempts).toBe(2);
		} finally {
			release.resolve();
			await engine.close();
		}
	});

	it("rechecks the owner when it finishes during conversation admission and stages only the independent start", async () => {
		const entered = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		const applied: (string | undefined)[] = [];
		const engine = new Engine({
			terminalParticipants: [
				{
					async beforeStart(event, scope) {
						if (event.runId !== "next") return;
						if (scope.kind !== "memory") throw new Error("Expected memory staging");
						scope.stage(() => applied.push(event.parentRunId));
						if (event.parentRunId) {
							entered.resolve();
							await release.promise;
						}
					},
					beforeTerminal() {},
				},
			],
		});
		try {
			engine.register({
				workflows: [
					{
						name: "turn",
						async run(ctx) {
							if (ctx.runId === "owner") await ctx.waitForSignal("ready", [finished.key("done")]);
							return ctx.runId;
						},
					},
				],
				activities: {},
			});
			for (const version of [undefined, 2])
				await expect(
					engine.startRun({
						workflow: "missing",
						runId: "none",
						input: null,
						...(version !== undefined && { version }),
					}),
				).rejects.toThrow(version ? "Unknown workflow: missing v2" : "Unknown workflow: missing");
			await engine.startRun({ workflow: "turn", runId: "owner", input: null });
			const next = engine.startRunForOwner("owner", { workflow: "turn", runId: "next", input: null });
			await entered.promise;
			await engine.sendSignal({ runId: "owner", signal: "finished", key: "done", payload: "done" });
			expect(await engine.waitForRun("owner", AbortSignal.timeout(2000))).toEqual({
				status: "completed",
				value: "owner",
			});
			release.resolve();
			expect((await next).created).toBe(true);
			expect(await engine.waitForRun("next", AbortSignal.timeout(2000))).toEqual({
				status: "completed",
				value: "next",
			});
			expect((await engine.getRunRecord("next"))?.parentRunId).toBeUndefined();
			expect(applied).toEqual([undefined]);
		} finally {
			release.resolve();
			await engine.close();
		}
	});
	it("reports the waiting child until a valid completion arrives and never revives a closed owner", async () => {
		const engine = new Engine();
		try {
			engine.register({
				workflows: [
					{
						name: "project",
						supervision: "drain",
						async run(ctx) {
							await ctx.startChild("review", { workflow: "review", runId: "revision", input: "draft" });
							return "submitted";
						},
					},
					{
						name: "review",
						signals: [finished],
						async run(ctx) {
							await ctx.waitForSignal("wait", [finished.key("done")]);
							return "reviewed";
						},
					},
				],
				activities: {},
			});
			const tree = engine.taskTreeSource("project");
			const read = async () => (await tree.read(BACKGROUND_CONTEXT)).value.nodes;
			const notify = vi.fn();
			const detach = expectCapability(tree, "subscribe").subscribe(notify);
			await engine.startRun({ workflow: "project", runId: "project", input: null });
			await vi.waitFor(async () => {
				expect(await read()).toMatchObject([
					{ runId: "project", status: "completing", blocked: [{ kind: "children", runIds: ["revision"] }] },
					{ runId: "revision", status: "running", blocked: [{ kind: "signal" }] },
				]);
			});
			expect(notify).toHaveBeenCalled();
			expect(await engine.listRunRecords()).toHaveLength(2);
			const signal = { signal: "finished", key: "done", runId: "revision" };
			await expect(engine.sendSignal({ ...signal, payload: "" })).rejects.toThrow();
			expect(await engine.getRun("revision")).toEqual({ status: "running" });
			await engine.sendSignal({ ...signal, payload: "ok" });
			expect(await engine.waitForRun("project")).toEqual({ status: "completed", value: "submitted" });
			expect((await read()).every((node) => node.status === "completed")).toBe(true);
			expect(await engine.sendSignal({ ...signal, payload: "again" })).toBe("closed");
			expect(await engine.canOwnConversation("project")).toBe(false);
			detach();
		} finally {
			await engine.close();
		}
	});
	it("cancels a blocked and queued writer at shutdown without starting the second writer", async () => {
		const engine = new Engine();
		const entered: string[] = [];
		engine.register({
			workflows: [
				{
					name: "edit",
					async run(ctx) {
						entered.push(ctx.runId);
						return ctx.waitForSignal("wait", [finished.key("done")]);
					},
				},
			],
			activities: {},
		});
		const tree = engine.taskTreeSource("second");
		try {
			const launch = (runId: string) =>
				engine.startRun({ workflow: "edit", input: null, runId, concurrencyKey: "folder" });
			await launch("first");
			await launch("second");
			expect((await tree.read(BACKGROUND_CONTEXT)).value.nodes).toMatchObject([
				{ status: "queued", blocked: [{ kind: "concurrency", key: "folder" }] },
			]);
		} finally {
			await engine.close();
		}
		expect(entered).toEqual(["first"]);
		await expect(tree.read(BACKGROUND_CONTEXT)).rejects.toThrow(/closed/i);
	});
	it("retries a rejected terminal write without repeating the task", async () => {
		const error = new Error("temporary write failure");
		const reported: unknown[] = [];
		let attempts = 0;
		const run = vi.fn(async () => "draft");
		const engine = new Engine({
			terminalParticipants: [
				{
					beforeTerminal() {
						if (++attempts === 1) throw error;
					},
				},
			],
			onError: (e) => reported.push(e),
		});
		try {
			engine.register({ workflows: [{ name: "draft", run }], activities: {} });
			await engine.startRun({ workflow: "draft", runId: "once", input: null });
			expect(await engine.waitForRun("once")).toEqual({ status: "completed", value: "draft" });
			expect(reported).toEqual([error]);
			expect(run).toHaveBeenCalledOnce();
			expect(attempts).toBe(2);
		} finally {
			await engine.close();
		}
	});
});

it("rejects an incompatible recorded revision after an activity without executing it twice", async () => {
	const engine = new ReplayTestEngine({ replayOnEveryStep: true });
	let range: [number, number] = [1, 2];
	const edit = vi.fn(async () => {
		range = [3, 3];
		return "saved";
	});
	try {
		engine.register({
			workflows: [
				{
					name: "document",
					async run(ctx) {
						await expectCapability(ctx, "version").version("layout", ...range);
						return ctx.step("save", "edit", null);
					},
				},
			],
			activities: { edit },
		});
		await engine.startRun({ workflow: "document", input: null, runId: "edit" });
		expect(await engine.waitForRun("edit")).toMatchObject({
			status: "failed",
			error: { code: "WORKFLOW_VERSION_MISMATCH" },
		});
		expect(engine.journalKeys("edit")).toContain("version:layout");
		expect(edit).toHaveBeenCalledOnce();
	} finally {
		await engine.close();
	}
});
