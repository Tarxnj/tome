import { defineSignal } from "@tome/agent";
import { Type } from "@tome/ai";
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

it("keeps transient delivery and termination failures distinct from settled runs", async () => {
	const { engine, instance } = setup();
	const failure = new Error("temporary outage");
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
});
it("requires an unambiguous signal validator when reconnecting to an existing workflow", async () => {
	const definitions = [Type.Boolean(), Type.String()].map((schema, index) => ({
		name: `receive${index}`,
		signals: [defineSignal({ name: "reply", schema })],
		async run() {
			return null;
		},
	}));
	const { engine } = setup();
	engine.register({ workflows: definitions, activities: {} });
	try {
		await expect(
			engine.sendSignal({ runId: signal.runId, signal: "reply", key: "id", payload: true }),
		).rejects.toThrow(/multiple registered/);
	} finally {
		await engine.close();
	}
});
