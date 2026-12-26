import { createModels } from "@tome/ai";
import type { ActivityContext } from "@tome/core/engine";
import { expect, it, vi } from "vitest";
import { expectCapability } from "../../../test/expect-present.ts";
import { createActivityHost } from "../src/activities/index.ts";
import { createRuntime, defineState, MemoryConversationStore } from "../src/index.ts";
import { createWorkflowLauncher } from "../src/runtime/extension-workflows.ts";
import { createWorkflowHookApi } from "../src/runtime/hook-workflow.ts";

async function boundary(startChild: NonNullable<ActivityContext["startChild"]>) {
	const models = createModels();
	const store = new MemoryConversationStore();
	const runtime = createRuntime({ models, store });
	const chat = await runtime.createConversation();
	const report = vi.fn();
	const host = createActivityHost({
		store,
		stream: runtime.stream,
		models: () => models,
		registry: runtime.registry,
		report,
	});
	const controller = new AbortController();
	const activity = {
		runId: "parent",
		stepKey: "afterTools",
		signal: controller.signal,
		attempt: 1,
		heartbeat() {},
		startChild,
	};
	const api = expectCapability(createWorkflowHookApi(host, chat.id, undefined, activity, "audit"), "runWorkflow");
	return {
		api,
		controller,
		report,
		async [Symbol.asyncDispose]() {
			await host.close();
			await runtime.close();
		},
	};
}

it("detaches a hook workflow from its caller before the engine accepts it and coalesces identical work", async () => {
	const received: unknown[] = [];
	await using f = await boundary(async (key, options) => {
		await Promise.resolve();
		received.push([key, options.input, options.workflow, options.parentClosePolicy]);
		return {
			runId: options.runId,
			async result() {
				return { status: "cancelled" };
			},
			async cancel() {},
		};
	});
	const request = { workflow: "  check  ", input: { path: ["original"] }, version: 2, concurrencyKey: "review" };
	const pending = f.api.runWorkflow("once", request);
	request.input.path[0] = "replaced";
	const duplicate = f.api.runWorkflow("once", { ...request, workflow: "check", input: { path: ["original"] } });
	expect(await pending).toEqual({ status: "cancelled" });
	expect(duplicate).toBe(pending);
	expect(received).toEqual([[JSON.stringify(["audit", "once"]), { path: ["original"] }, "check", "cancel"]]);
	const same = { ...request, input: { path: ["original"] } };
	for (const other of [
		request,
		{ ...same, workflow: "different" },
		{ ...same, version: 3 },
		{ ...same, concurrencyKey: "elsewhere" },
	]) {
		await expect(f.api.runWorkflow("once", other)).rejects.toThrow(/already used/);
	}
});

it("reports a failed child cleanup without replacing the failure seen by the hook", async () => {
	const lost = new Error("lost response"),
		cleanup = new Error("lost connection");
	await using f = await boundary(async (_key, options) => ({
		runId: options.runId,
		async result() {
			throw lost;
		},
		async cancel() {
			throw cleanup;
		},
	}));
	await expect(f.api.runWorkflow("action", { workflow: "check", input: null })).rejects.toBe(lost);
	expect(f.report).toHaveBeenCalledWith(cleanup, expect.objectContaining({ runId: "parent", kind: "run_error" }));
});

it("guards names and inputs, and keeps typed state in the hook's conversation", async () => {
	const forbidden = vi.fn(async () => {
		throw new Error("unexpected dispatch");
	});
	await using f = await boundary(forbidden);
	await expect(f.api.runWorkflow("work", { workflow: "  ", input: null })).rejects.toThrow(/non-empty/);
	await expect(f.api.runWorkflow("work", { workflow: "check", input: Number.NaN })).rejects.toThrow();
	const state = defineState({ namespace: "checked", initial: () => 0 });
	await f.api.writeState(state, 3);
	await f.api.updateState(state, (count) => count + 2);
	expect(await f.api.readState(state)).toBe(5);
	f.controller.abort(new Error("stopping"));
	await expect(f.api.runWorkflow("work", { workflow: "check", input: null })).rejects.toThrow(/stopping/);
	expect(forbidden).not.toHaveBeenCalled();
});

it("shares a synchronous launcher failure with the caller that reentered under the same key", async () => {
	const request = { workflow: "child", input: 1 };
	const starts = vi.fn();
	const entered: Promise<unknown>[] = [];
	const run = createWorkflowLauncher(new AbortController().signal, () => {
		starts();
		entered.push(run("same", request));
		throw new Error("child startup failed");
	});
	const result = run("same", request);
	expect(entered).toEqual([result]);
	await expect(result).rejects.toThrow("child startup failed");
	await expect(run("same", request)).rejects.toThrow("child startup failed");
	expect(starts).toHaveBeenCalledTimes(1);
});

it("waits for cancellation to finish when a hook loses its first child result", async () => {
	const stopped = new Error("connection lost");
	const events: string[] = [];
	await using f = await boundary(async (_key, options) => ({
		runId: options.runId,
		async result() {
			events.push("wait");
			if (events.length === 1) throw stopped;
			return { status: "cancelled" };
		},
		async cancel() {
			events.push("cancel");
		},
	}));
	await expect(f.api.runWorkflow("action", { workflow: "check", input: null })).rejects.toBe(stopped);
	expect(events).toEqual(["wait", "cancel", "wait"]);
	expect(f.report).not.toHaveBeenCalled();
});
