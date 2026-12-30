import { openNodeSqliteStore } from "@tome/agent/store/sqlite/node";
import { createRuntime, defineSignal } from "@tome/agent";
import { createModels, Type } from "@tome/ai";
import { describe, expect, it, vi } from "vitest";
import {
	CloudflareWorkflowsEngine,
	type CloudflareInstanceStatus,
	type CloudflareWorkflowInstance,
} from "../src/index.ts";

const signal = { runId: "order", signal: "approved", key: "review", payload: true };
function setup() {
	const instance: CloudflareWorkflowInstance = {
		id: signal.runId,
		status: async () => ({ status: "running" }),
		sendEvent: async () => {},
		terminate: async () => {},
	};
	const binding = { get: async () => instance, create: async () => instance };
	return { engine: new CloudflareWorkflowsEngine({ binding }), instance, binding };
}

describe("Cloudflare workflow instance lifecycle", () => {
	it.each(["lookup", "status"] as const)("handles a missing instance during %s", async (stage) => {
		const { engine, binding, instance } = setup();
		const gone = async () => {
			throw new Error("Instance not found");
		};
		if (stage === "lookup") binding.get = gone;
		else instance.status = gone;
		await expect(engine.getRun(signal.runId)).resolves.toBeUndefined();
		await expect(engine.sendSignal(signal)).resolves.toBe("not_found");
		await expect(engine.cancelRun(signal.runId)).resolves.toBe("not_found");
		await expect(engine.waitForRun(signal.runId)).rejects.toThrow("Unknown run");
	});

	it.each([
		[
			{ status: "complete", output: 0 },
			{ status: "completed", value: 0 },
		],
		[{ status: "complete" }, { status: "completed", value: null }],
		[
			{ status: "errored", error: "unavailable" },
			{ status: "failed", error: { message: "unavailable" } },
		],
		[
			{ status: "errored", error: { name: "Error", message: "offline" } },
			{ status: "failed", error: { message: "offline" } },
		],
		[{ status: "errored" }, { status: "failed", error: { message: "Cloudflare Workflow instance errored" } }],
		[{ status: "terminated" }, { status: "cancelled" }],
	] as const)("leaves settled instances untouched for %j", async (status, outcome) => {
		const { instance, engine } = setup();
		instance.status = async () => status;
		const send = vi.spyOn(instance, "sendEvent");
		const stop = vi.spyOn(instance, "terminate");
		await expect(engine.waitForRun(signal.runId)).resolves.toMatchObject(outcome);
		await expect(engine.cancelRun(signal.runId)).resolves.toBe("settled");
		await expect(engine.sendSignal(signal)).resolves.toBe("closed");
		expect(send).not.toHaveBeenCalled();
		expect(stop).not.toHaveBeenCalled();
	});

	it.each(["send", "cancel"])("handles disappearance while verifying a failed %s", async (operation) => {
		const { instance, engine } = setup();
		vi.spyOn(instance, "status")
			.mockResolvedValueOnce({ status: "running" })
			.mockRejectedValueOnce(new Error("Instance not found"));
		instance.sendEvent = instance.terminate = async () => {
			throw new Error("Instance not running");
		};
		try {
			const result = operation === "send" ? engine.sendSignal(signal) : engine.cancelRun(signal.runId);
			await expect(result).resolves.toBe("not_found");
		} finally {
			await engine.close();
		}
	});

	it("reports disappearance or completion during delivery and propagates transient failures", async () => {
		const { instance, engine } = setup();
		for (const [message, sent, cancelled] of [
			["unknown instance", "not_found", "not_found"],
			["already complete", "closed", "settled"],
		]) {
			const reject = async () => {
				throw new Error(message);
			};
			instance.sendEvent = reject;
			instance.terminate = reject;
			await expect(engine.sendSignal(signal)).resolves.toBe(sent);
			await expect(engine.cancelRun(signal.runId)).resolves.toBe(cancelled);
		}
		instance.status = async () => {
			throw new Error("service busy");
		};
		await expect(engine.getRun(signal.runId)).rejects.toThrow("service busy");
		await expect(engine.sendSignal(signal)).rejects.toThrow("service busy");
		await expect(engine.cancelRun(signal.runId)).rejects.toThrow("service busy");
	});

	it.each(["close", "abort"])(
		"stops a pending remote status check on %s without terminating the workflow",
		async (action) => {
			const { engine, instance } = setup();
			const started = Promise.withResolvers<void>();
			const reply = Promise.withResolvers<CloudflareInstanceStatus>();
			instance.status = () => {
				started.resolve();
				return reply.promise;
			};
			const stop = vi.spyOn(instance, "terminate");
			const controller = new AbortController();
			const wait = engine.waitForRun(signal.runId, controller.signal);
			await started.promise;
			if (action === "close") await engine.close();
			else controller.abort(new Error("user stopped waiting"));
			reply.resolve({ status: "complete", output: "finished remotely" });
			await expect(wait).rejects.toThrow(action === "close" ? /closed/ : /user stopped/);
			expect(stop).not.toHaveBeenCalled();
			if (action === "close") await expect(engine.waitForRun(signal.runId)).rejects.toThrow(/closed/);
			else
				await expect(engine.waitForRun(signal.runId)).resolves.toEqual({
					status: "completed",
					value: "finished remotely",
				});
			await engine.close();
		},
	);

	it("handles cancellation during polling and closes further admissions", async () => {
		const { engine, instance } = setup();
		const controller = new AbortController();
		const checked = Promise.withResolvers<void>();
		instance.status = async (): Promise<CloudflareInstanceStatus> => {
			checked.resolve();
			return { status: "waiting" };
		};
		const wait = engine.waitForRun(signal.runId, controller.signal);
		await checked.promise;
		controller.abort(new Error("stopped locally"));
		await expect(wait).rejects.toThrow("stopped locally");
		await engine.close();
		await expect(engine.sendSignal(signal)).resolves.toBe("closed");
		await expect(engine.cancelRun(signal.runId)).rejects.toThrow("closed");
		expect(() => engine.register({ workflows: [], activities: {} })).toThrow(/closed/);
		await expect(engine.startRun({ runId: "late", workflow: "example", input: null })).rejects.toThrow("closed");
	});
});

it.each(["temporary outage", "service not running", "Cannot terminate while service is unavailable"])(
	"keeps %s distinct from settled runs",
	async (message) => {
		const { engine, instance } = setup();
		const failure = new Error(message);
		instance.sendEvent = instance.terminate = async () => {
			throw failure;
		};
		try {
			await expect(engine.sendSignal(signal)).rejects.toBe(failure);
			await expect(engine.cancelRun(signal.runId)).rejects.toBe(failure);
			await expect(engine.getRun(signal.runId)).resolves.toEqual({ status: "running" });
		} finally {
			await engine.close();
		}
	},
);
it("requires an unambiguous signal validator when reconnecting to an existing workflow", async () => {
	const definitions = [Type.Boolean(), Type.String()].map((schema, index) => ({
		name: `receive${index}`,
		signals: [defineSignal({ name: "reply", schema })],
		async run() {
			return null;
		},
	}));
	const single = setup().engine;
	try {
		single.register({ workflows: definitions.slice(0, 1), activities: {} });
		await expect(single.sendSignal({ ...signal, signal: "reply", payload: "wrong" })).rejects.toThrow(
			/reply|boolean/i,
		);
		await expect(single.sendSignal({ ...signal, signal: "reply" })).resolves.toBe("delivered");
	} finally {
		await single.close();
	}
	const { engine, binding } = setup();
	engine.register({ workflows: definitions, activities: {} });
	try {
		const send = () => engine.sendSignal({ runId: signal.runId, signal: "reply", key: "id", payload: true });
		await expect(send()).rejects.toThrow(/multiple registered/);
		vi.spyOn(binding, "create").mockRejectedValueOnce(new Error("Instance already exists"));
		const retry = await engine.startRun({ runId: signal.runId, workflow: "receive0", input: null });
		expect(retry.created).toBe(false);
		await expect(send()).rejects.toThrow(/multiple registered/);
	} finally {
		await engine.close();
	}
});

it("snapshots a completed workflow before handing it to the caller", async () => {
	const { engine, instance } = setup();
	const shared = { items: [1, 2] };
	instance.status = async () => ({ status: "complete", output: shared });
	const observed = await engine.getRun(signal.runId);
	shared.items.push(3);
	expect(observed).toEqual({ status: "completed", value: { items: [1, 2] } });
});
it("rejects a non-JSON result supplied by a workflow binding", async () => {
	const { engine, instance } = setup();
	const invalid: Record<string, unknown> = {};
	invalid.self = invalid;
	instance.status = async () => ({ status: "complete", output: invalid });
	await expect(engine.waitForRun(signal.runId)).rejects.toThrow(/cycl|circular/i);
});

it("validates the signal and its version before saving a workflow answer", async () => {
	const { engine, instance } = setup();
	const send = vi.spyOn(instance, "sendEvent");
	const approved = defineSignal({ name: signal.signal, schema: Type.Boolean(), version: 2 });
	const job = { name: "review", signals: [approved], run: async () => null };
	const runtime = createRuntime({ models: createModels(), engine, workflows: [job], ownsEngine: true });
	try {
		const run = await runtime.startWorkflow(job, null, { runId: signal.runId });
		const read = () => runtime.store.consumeSignal(run.runId, [approved.key(signal.key)]);
		await expect(runtime.sendSignal(run.runId, signal.signal, signal.key, "yes")).rejects.toMatchObject({
			name: "SignalValidationError",
			runId: signal.runId,
		});
		expect.soft(await read()).toBeUndefined();
		await expect.soft(run.signal({ ...approved, version: 1 }, signal.key, true)).rejects.toMatchObject({
			name: "SignalValidationError",
		});
		expect.soft(await read()).toBeUndefined();
		expect.soft(send).not.toHaveBeenCalled();
		expect(await run.signal(approved, signal.key, true)).toBe("delivered");
		expect(await read()).toMatchObject({ value: true });
	} finally {
		await runtime.close();
	}
});

it("buffers and sends the same registered transformation once for each signal key", async () => {
	const { engine, instance } = setup();
	const send = vi.spyOn(instance, "sendEvent");
	const registered = { name: "reply", parse: (input: unknown) => `answer:${input}` };
	const job = { name: "question", signals: [registered], run: async () => null };
	const runtime = createRuntime({ models: createModels(), engine, workflows: [job], ownsEngine: true });
	try {
		const run = await runtime.startWorkflow(job, null, { runId: signal.runId });
		expect(await run.signal("reply", "raw", "yes")).toBe("delivered");
		expect(await run.signal({ name: "reply", parse: () => "changed" }, "typed", "no")).toBe("delivered");
		for (const [key, value] of [
			["raw", "answer:yes"],
			["typed", "answer:no"],
		] as const) {
			expect.soft(await runtime.store.consumeSignal(run.runId, [{ signal: "reply", key }])).toMatchObject({ value });
			expect.soft(await run.signal("reply", key, "replacement")).toBe("duplicate");
		}
		expect(send.mock.calls.map(([event]) => event.payload)).toEqual(['"answer:yes"', '"answer:no"']);
	} finally {
		await runtime.close();
	}
});

it("recovers an interrupted signal with the same value and keeps the acknowledgement across runtime restarts", async () => {
	const { binding, instance } = setup();
	const store = await openNodeSqliteStore(":memory:");
	const open = () =>
		createRuntime({
			models: createModels(),
			engine: new CloudflareWorkflowsEngine({ binding }),
			ownsEngine: true,
			store,
		});
	const failure = new Error("No reply from event service");
	const send = vi.spyOn(instance, "sendEvent").mockRejectedValueOnce(failure);
	let runtime = open();
	const submit = (answer: boolean) => runtime.sendSignal(signal.runId, signal.signal, signal.key, answer);
	try {
		await expect(submit(true)).rejects.toBe(failure);
		await runtime.close();
		runtime = open();
		expect.soft(await submit(false)).toBe("duplicate");
		expect.soft(send).toHaveBeenCalledTimes(1);
		expect(await submit(true)).toBe("delivered");
		await runtime.close();
		runtime = open();
		expect.soft(await submit(true)).toBe("duplicate");
		expect(send.mock.calls.map(([event]) => event.payload)).toEqual(["true", "true"]);
		expect(await store.consumeSignal(signal.runId, [signal])).toMatchObject({ value: true });
	} finally {
		await runtime.close();
		await store.close();
	}
});

it("sends one event for concurrent copies of the same signal", async () => {
	const { engine, instance } = setup();
	const runtime = createRuntime({ models: createModels(), engine, ownsEngine: true });
	const send = vi.spyOn(instance, "sendEvent");
	const submit = () => runtime.sendSignal(signal.runId, signal.signal, signal.key, true);
	try {
		expect((await Promise.all([submit(), submit()])).sort()).toEqual(["delivered", "duplicate"]);
		expect(send).toHaveBeenCalledTimes(1);
	} finally {
		await runtime.close();
	}
});

it("does not buffer rejected submission notifications", async () => {
	const { engine, instance } = setup();
	const send = vi.spyOn(instance, "sendEvent");
	const approved = defineSignal({ name: signal.signal, schema: Type.Boolean() });
	const job = { name: "review", signals: [approved], run: async () => null };
	const errors: unknown[] = [];
	const runtime = createRuntime({
		models: createModels(),
		engine,
		workflows: [job],
		ownsEngine: true,
		onReport(error) {
			errors.push(error);
		},
	});
	try {
		const run = await runtime.startWorkflow(job, null, { runId: signal.runId });
		const chat = await runtime.createConversation();
		await chat.submit({
			type: "write",
			entry: { kind: "note" },
			notify: { runId: run.runId, signal: signal.signal, key: signal.key },
		});
		expect(errors).toMatchObject([{ name: "SignalValidationError" }]);
		expect(send).not.toHaveBeenCalled();
		expect(await runtime.store.consumeSignal(run.runId, [approved.key(signal.key)])).toBeUndefined();
	} finally {
		await runtime.close();
	}
});

it("reports the remote status when cancellation itself is ambiguous", async () => {
	for (const result of ["complete", "missing", "unavailable"]) {
		const { engine, instance } = setup();
		const transient = new Error("status temporarily unavailable");
		let failed = false;
		instance.terminate = async () => {
			failed = true;
			throw new Error("Cannot terminate");
		};
		instance.status = async () => {
			if (!failed) return { status: "running" };
			if (result === "complete") return { status: "complete", output: "finished" };
			if (result === "missing") throw new Error("unknown instance");
			throw transient;
		};
		try {
			const cancellation = engine.cancelRun(signal.runId);
			if (result === "unavailable") await expect(cancellation).rejects.toBe(transient);
			else await expect(cancellation).resolves.toBe(result === "missing" ? "not_found" : "settled");
		} finally {
			await engine.close();
		}
	}
});
