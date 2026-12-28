import { expect, it, vi } from "vitest";
import { expectPresent } from "../../../test/expect-present.ts";
import { fauxAssistantMessage, fauxToolCall, Type } from "@tome/ai";
import { BACKGROUND_CONTEXT as context } from "@tome/spine/context";
import {
	defineState,
	InProcessEngine,
	type ToolExecutionApi,
	type NestedToolExecutionResult,
	type ToolRegistration,
} from "../src/index.ts";
import { executeSingleInvocation } from "../src/tools/invocation.ts";
import type { SingleInvocationParams } from "../src/tools/tool-preparation.ts";
import { turnWorker } from "./turn-worker.ts";

type Fixture = Awaited<ReturnType<typeof turnWorker>>;
const call = fauxToolCall("sample", {}, { id: "own" });
const execute = (f: Fixture, handle: ToolRegistration["execute"], options: Partial<SingleInvocationParams> = {}) =>
	executeSingleInvocation({
		host: f.host,
		conversationId: f.chat.id,
		runId: "project",
		stepKey: "write",
		signal: f.context.signal,
		tool: { name: "sample", description: "Demo", parameters: Type.Object({}), execute: handle },
		args: {},
		call,
		context,
		emitProgress: true,
		nested: false,
		...options,
	});
const cannotStart = async (): Promise<never> => {
	throw new Error("must not dispatch");
};

it("refuses output, new nested calls and workflow launches from a completed tool", async () => {
	const engine = new InProcessEngine();
	try {
		await using f = await turnWorker({}, { engine });
		const seen = Promise.withResolvers<ToolExecutionApi>();
		const start = vi.fn(cannotStart);
		const handle: ToolRegistration["execute"] = async (_, api) => {
			api.output("");
			expect((await api.agent()).tools).toContainEqual(expect.objectContaining({ name: "search" }));
			expect(await api.getMemo("status")).toBeUndefined();
			expect(await expectPresent(api.suspendedNestedRunIds)(["missing"])).toBeUndefined();
			expect(await expectPresent(api.suspendedNestedRunIds)([])).toBeUndefined();
			seen.resolve(api);
			return {};
		};
		const done = await execute(f, handle, { startChild: start });
		expect(done).toMatchObject({ result: {}, retained: { text: "" } });
		const api = await seen.promise;
		for (const write of [
			() => api.output("wrong"),
			() => api.retainedOutput(),
			() => api.diagnostic({ severity: "info", message: "late" }),
			() => api.details(4),
		])
			expect(write).toThrow(/settled/);
		await expect(api.executeTool("search", {}, context)).rejects.toThrow(/settled/);
		await expect(expectPresent(api.runWorkflow)("late", { workflow: "test", input: null })).rejects.toThrow(
			/settled/,
		);
		expect(start).not.toHaveBeenCalled();
	} finally {
		await engine.close();
	}
});

it.each(["putMemo", "putState", "writeState", "updateState", "updateStateWithMemo"])(
	"blocks late %s writes after tool completion",
	async (name) => {
		await using f = await turnWorker();
		const seen = Promise.withResolvers<ToolExecutionApi>();
		const state = defineState({ namespace: "account", initial: () => 0 });
		await execute(f, async (_, api) => {
			seen.resolve(api);
			return {};
		});
		const api = await seen.promise;
		const late = () => {
			switch (name) {
				case "putMemo":
					return api.putMemo("status", "late");
				case "writeState":
					return api.writeState(state, 1);
				case "updateState":
					return api.updateState(state, () => 1);
				case "updateStateWithMemo":
					return expectPresent(api.updateStateWithMemo)("account", () => 1, { key: "status", value: "late" });
				default:
					return api.putState("account", 1);
			}
		};
		await expect(late()).rejects.toThrow(/settled/);
		expect(await f.chat.readState(state)).toBe(0);
		expect(await f.store.getMemo("tool-memo-v2:project:write:status")).toBeUndefined();
		expect(await f.store.getMemo('tool-memo-v3:["project","write","status"]')).toBeUndefined();
	},
);

it("keeps a progress listener from changing the saved diagnostic", async () => {
	await using f = await turnWorker();
	f.chat.subscribe((event) => {
		if (event.type === "tool_progress" && event.diagnostics?.[0])
			Reflect.set(event.diagnostics[0], "message", "edited");
	});
	const result = await execute(f, async (_, api) => {
		api.diagnostic({ severity: "warn", message: "not connected" });
		return {};
	});
	expect(result).toMatchObject({ diagnostics: [{ message: "not connected" }] });
	const saved = await f.store.listProgress(f.chat.id, { runId: "project" });
	expect(saved).toMatchObject([{ payload: { diagnostics: [{ message: "not connected" }] } }]);
});

it("supports a JavaScript tool with no return value and a partial text stream", async () => {
	await using f = await turnWorker();
	const result = await execute(
		f,
		vi.fn().mockImplementation((_args: unknown, api: ToolExecutionApi) => {
			api.output(Uint8Array.of(0xe2));
			api.output(Uint8Array.of(0x82, 0xac));
		}),
	);
	expect(result).toMatchObject({ result: {}, retained: { text: "€" } });
});

it.each(["return", "throw"])("preserves details when handling an invalid %s", async (mode) => {
	await using f = await turnWorker();
	const result = await execute(f, async (_, api) => {
		api.details({ processed: 2 });
		if (mode === "throw") throw new Error("offline");
		return { kind: "sleep", until: NaN };
	});
	expect(result).toMatchObject({
		result: { isError: true, diagnostics: [{ code: mode === "throw" ? "tool_error" : "invalid_park" }] },
		details: { processed: 2 },
	});
});

it("suppresses a transient write failure on cancellation but reports the failed final save", async () => {
	await using f = await turnWorker();
	const stop = new AbortController();
	const original = new Error("stopping"),
		final = new Error("final save");
	const save = vi
		.spyOn(f.store, "putProgress")
		.mockImplementationOnce(async () => {
			stop.abort(original);
			throw original;
		})
		.mockRejectedValueOnce(final);
	await expect(
		execute(
			f,
			async (_, api) => {
				api.output("partial");
				await new Promise<void>((resolve) => api.signal.addEventListener("abort", () => resolve(), { once: true }));
				api.signal.throwIfAborted();
				return {};
			},
			{ signal: stop.signal },
		),
	).rejects.toBe(original);
	expect(save).toHaveBeenCalledTimes(2);
	expect(f.report).toHaveBeenCalledExactlyOnceWith(
		final,
		{ kind: "host_error", callback: "store.putProgress" },
		expect.anything(),
	);
});

it("projects the approved inline target even if a nested tool changes its own arguments", async () => {
	await using f = await turnWorker();
	const agent = await f.host.resolveAgent(f.chat.id, context);
	const search = expectPresent(agent.tools[0]);
	const subject = vi.fn().mockReturnValueOnce({ key: "approved" }).mockReturnValueOnce([]);
	const parameters = Type.Object({ key: Type.String() });
	const executeSearch: ToolRegistration<typeof parameters>["execute"] = async (args, api) => {
		args.key = "changed";
		api.details({ rows: 2 });
		return {};
	};
	const callable = { ...search, subject, parameters, execute: executeSearch };
	const { gateRegistryToken: _, ...host } = f.host;
	const results: NestedToolExecutionResult[] = [];
	const result = await execute(
		f,
		async (_, api, ctx) => {
			for (const key of ["first", "second"])
				results.push(await api.executeTool("search", { key: "approved" }, ctx, { key }));
			return {};
		},
		{ host: { ...host, resolveAgent: async () => ({ ...agent, callable: [callable] }) } },
	);
	expect(result).toMatchObject({ result: {} });
	expect(results).toMatchObject([
		{ subject: { key: "approved" }, details: { rows: 2 } },
		{ diagnostics: [{ code: "subject_dropped" }] },
	]);
	expect(subject.mock.calls).toEqual([[{ key: "approved" }], [{ key: "approved" }]]);
});

it("does not report an active child as suspended while its workflow is running", async () => {
	const engine = new InProcessEngine();
	const launched = Promise.withResolvers<void>();
	const finished = Promise.withResolvers<void>();
	try {
		await using f = await turnWorker({}, { engine });
		const observed = vi.fn();
		const result = await execute(
			f,
			async (_, api, ctx) => {
				const child = await api.executeTool("search", {}, ctx, { key: "entry", wait: false });
				await launched.promise;
				observed(await expectPresent(api.suspendedNestedRunIds)(["entry"]));
				finished.resolve();
				await child.result();
				return {};
			},
			{
				startChild: async (_, options) => ({
					runId: options.runId,
					handoff() {},
					cancel: async () => {},
					result: async () => {
						launched.resolve();
						await finished.promise;
						return { status: "cancelled" };
					},
				}),
			},
		);
		expect(result).toMatchObject({ result: {} });
		expect(observed).toHaveBeenCalledExactlyOnceWith(undefined);
	} finally {
		finished.resolve();
		await engine.close();
	}
});

it("rejects invalid controls before saving a nested result or charging usage", async () => {
	await using f = await turnWorker({
		afterTool: vi.fn().mockReturnValue({ usage: fauxAssistantMessage("").usage, control: { addTools: true } }),
	});
	const charge = vi.spyOn(f.store, "recordUsage");
	const caught = vi.fn();
	await execute(f, async (_, api, ctx) => {
		try {
			await api.executeTool("search", {}, ctx, { key: "unsafe" });
		} catch (e) {
			caught(e);
		}
		return {};
	});
	expect(caught).toHaveBeenCalledWith(expect.objectContaining({ message: "Invalid tool control." }));
	expect(charge).not.toHaveBeenCalled();
	expect(await f.store.getMemo("nested-v2:project:write:unsafe")).toBeUndefined();
	expect(await f.store.getMemo('nested-v3:["project","write","unsafe"]')).toBeUndefined();
});
