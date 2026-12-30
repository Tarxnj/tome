import { getEventListeners } from "node:events";
import { expect, it, vi } from "vitest";
import { createActivityChildren, recordedActivityChildren, type ActivityChildOwner } from "../src/engine/index.ts";

const job = { workflow: "worker", runId: "one", input: null };
function attempt(options: Partial<ActivityChildOwner> = {}, previous?: ReadonlyMap<string, string>) {
	const controller = new AbortController();
	const cancel = vi.fn<ActivityChildOwner["cancel"]>(async () => "cancelled" as const);
	const children = createActivityChildren(
		"apply",
		{
			signal: controller.signal,
			interrupted: () => false,
			start: async (_, input) => input.runId,
			wait: async (_key: string, _id: string, signal: AbortSignal) =>
				new Promise((_, reject) => {
					signal.addEventListener("abort", () => reject(signal.reason), { once: true });
				}),
			cancel,
			...options,
		},
		previous,
	);
	return { controller, cancel, children };
}

it("keeps the attempt open for late admission without releasing a cancelled child twice", async () => {
	const opening = Promise.withResolvers<string>();
	const { children, controller, cancel } = attempt({ start: () => opening.promise });
	const handle = children.startChild("worker", job);
	const finishing = children.finish();
	controller.abort(new Error("stop"));
	opening.resolve(job.runId);
	const child = await handle;
	await finishing;
	expect(cancel).toHaveBeenCalledExactlyOnceWith(job.runId, "stop");
	expect(children.cancelled).toEqual(children.keys);
	expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
	await expect(child.cancel()).rejects.toThrow("Activity already completed");
	await expect(child.result()).rejects.toThrow("Activity already completed");
});
it("releases local readers on handoff or lost ownership while keeping the child alive", async () => {
	for (const handoff of [true, false]) {
		const { children, cancel, controller } = attempt({ interrupted: () => !handoff });
		const handle = await children.startChild("worker", job);
		const reading = handle.result();
		expect(handle.result()).toBe(reading);
		if (handoff) handle.handoff?.();
		controller.abort();
		await children.finish();
		await expect(reading).rejects.toBeInstanceOf(Error);
		expect(cancel).not.toHaveBeenCalled();
		expect(children.cancelled.size).toBe(0);
		expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
	}
});
it("reports a failed abort to the caller and cleanup without dropping the pending child", async () => {
	const failure = new Error("Cancellation was not saved");
	const stop = vi.fn<ActivityChildOwner["cancel"]>().mockRejectedValue(failure);
	const { children, controller } = attempt({ cancel: stop });
	const child = await children.startChild("task", job);
	const reading = child.result();
	controller.abort(new Error("stop now"));
	await expect(reading).rejects.toBe(failure);
	await expect(children.finish("retry")).rejects.toBe(failure);
	expect(stop).toHaveBeenCalledExactlyOnceWith(job.runId, "stop now");
	expect([...children.pending.values()]).toEqual([job.runId]);
	expect(children.cancelled.size).toBe(0);
	expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
});
it("reports cancellation failures after releasing every worker and rejects late starts", async () => {
	const failure = new Error("storage unavailable");
	const stop = vi.fn<ActivityChildOwner["cancel"]>(async (id) => {
		if (id === "one") throw failure;
		return "cancelled" as const;
	});
	const { children } = attempt({ cancel: stop });
	await children.startChild("worker", job);
	await children.startChild("second", { ...job, runId: "two" });
	await expect(children.finish()).rejects.toBe(failure);
	expect(stop).toHaveBeenCalledTimes(2);
	expect(children.cancelled.size).toBe(1);
	await expect(children.startChild("third", job)).rejects.toThrow("Activity already completed");
});
it("forgets an explicitly cancelled key once, even when the child finished first", async () => {
	const stop = vi.fn<ActivityChildOwner["cancel"]>(async () => "settled" as const);
	const { children } = attempt({ cancel: stop });
	const handle = await children.startChild("worker", job);
	await Promise.all([handle.cancel("first"), handle.cancel("second")]);
	await children.finish();
	expect(children.cancelled).toEqual(children.keys);
	expect(stop).toHaveBeenCalledExactlyOnceWith("one", "first");
});

it("keeps a handed-off run even if another handle to the same child goes out of scope", async () => {
	const { children, cancel } = attempt();
	await children.startChild("first", job);
	const claimed = await children.startChild("second", job);
	claimed.handoff?.();
	await children.finish();
	expect(cancel).not.toHaveBeenCalled();
});
it("does not cancel an earlier retry key after reattaching and handing off the same run under a new key", async () => {
	const { children: first } = attempt();
	await first.startChild("first", job);
	await first.finish("retry");
	const cancel = vi.fn<ActivityChildOwner["cancel"]>(async () => "cancelled" as const);
	const other = createActivityChildren(
		"apply",
		{
			signal: new AbortController().signal,
			interrupted: () => false,
			cancel,
			start: async (_, input) => input.runId,
			async wait() {
				throw new Error("unexpected wait");
			},
		},
		first.pending,
	);
	const claimed = await other.startChild("second", job);
	claimed.handoff?.();
	await other.finish();
	expect(cancel).not.toHaveBeenCalled();
});

it("restores only earlier handoffs and still cleans up unclaimed and newly opened work", async () => {
	const { children: first } = attempt();
	await first.startChild("first", job);
	await first.startChild("other", { ...job, runId: "two" });
	await first.finish("retry");
	const { children, cancel } = attempt({}, first.pending);
	await children.startChild("new", { ...job, runId: "three" });
	children.restoreChildHandoffs(["one", "three", "unrelated"]);
	await children.finish();
	expect(cancel.mock.calls.map(([id]) => id).sort()).toEqual(["three", "two"]);
	expect(() => children.restoreChildHandoffs(["two"])).toThrow("Activity already completed");
});

it("groups pending admissions without reviving children of committed steps", () => {
	const row = { kind: "activity_child", value_json: '"child"', status: "ok" };
	const key = 'activity:["step,1","task"]';
	const rows = new Map([
		["step:finished", { ...row, kind: "step" }],
		['child:activity:["finished","work"]', row],
		[`child:${key}`, row],
	]);
	expect(recordedActivityChildren(rows)).toEqual(new Map([["step,1", new Map([[key, "child"]])]]));
	for (const invalid of ["bad", "{}", '["wrong"]', '[4,"one"]', '["two",4]']) {
		expect(() => recordedActivityChildren(new Map([[`child:activity:${invalid}`, row]]))).toThrow();
	}
});

it("admits an activity child with the policy checked before dispatch", async () => {
	const { children } = attempt({
		async start(_, options) {
			if (options.parentClosePolicy !== "cancel") throw new Error("Child escaped its parent");
			return options.runId;
		},
	});
	let selected = false;
	const child = await children.startChild("work", {
		...job,
		get parentClosePolicy(): "cancel" | "abandon" {
			if (selected) return "abandon";
			selected = true;
			return "cancel";
		},
	});
	expect(child.runId).toBe(job.runId);
	child.handoff?.();
	await expect(children.startChild("detached", { ...job, parentClosePolicy: "abandon" })).rejects.toThrow(/owned/);
	await children.finish();
});
