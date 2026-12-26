import type { ActivityContext, DurableEngine, WorkflowContext, WorkflowDefinition } from "@tome/core/engine";
import { expect } from "vitest";

export const starts = [
	"root",
	"owner",
	"workflow",
	"activity",
	"signal",
	"wait",
	"winner",
	"deadlines",
	"step",
	"waittime",
] as const;

function request(id: string) {
	return { runId: id, workflow: "snapshot.echo", input: { values: ["submitted"] }, trace: { parent: "sent" } };
}
function reuse(options: ReturnType<typeof request>) {
	options.runId = "later";
	options.input.values[0] = "changed";
	options.trace.parent = "different";
}

async function launch(ctx: WorkflowContext | ActivityContext) {
	if (!ctx.startChild) throw new Error("Expected child support");
	const options = request("child");
	const pending = ctx.startChild("run", options);
	reuse(options);
	const child = await pending;
	if (child.runId !== "child") return child.runId;
	const result = await child.result();
	return result.status === "completed" ? result.value : result.status;
}

const workflows: WorkflowDefinition[] = [
	{
		name: "snapshot.step",
		async run(wf) {
			const data = { values: ["submitted"] };
			const options = { timeoutMs: 1_000, heartbeatTimeoutMs: 500, retry: { maxAttempts: 1 } };
			const pending = wf.step("inspect", "mutate", data, options);
			data.values[0] = "later";
			options.timeoutMs = options.heartbeatTimeoutMs = options.retry.maxAttempts = -1;
			const observed = await pending;
			if (data.values[0] !== "later") throw new Error("Activity mutated the workflow input");
			return observed;
		},
	},
	{
		name: "snapshot.waittime",
		async run(wf) {
			for (const value of [-(2 ** 53), 2 ** 53]) {
				await expect(wf.sleepUntil(`sleep${value}`, value)).rejects.toThrow(RangeError);
				await expect(wf.waitForSignal(`wait${value}`, [], { deadlineMs: value })).rejects.toThrow(RangeError);
			}
			return { values: ["submitted"] };
		},
	},
	{
		name: "snapshot.deadlines",
		async run(wf) {
			let timeouts = 0;
			let heartbeats = 0;
			const value = await wf.step("load", "echo", "submitted", {
				get timeoutMs() {
					if (++timeouts !== 1) throw new Error("Reread step timeout");
					return 1000;
				},
				get heartbeatTimeoutMs() {
					if (++heartbeats !== 1) throw new Error("Reread heartbeat timeout");
					return 500;
				},
			});
			return { values: [value] };
		},
	},
	{
		name: "snapshot.signal",
		run: async (wf) => {
			const wake = await wf.waitForSignal("listen", [{ signal: "received", key: "reply" }]);
			return wake.kind === "signal" ? wake.value : null;
		},
	},
	{
		name: "snapshot.wait",
		run: async (wf) => {
			const address = { signal: "received", key: "reply" };
			const watched = [address];
			const deadline = { deadlineMs: (await wf.now("time")) + 1500 };
			const waiting = wf.waitForSignal("listen", watched, deadline);
			address.key = "unrelated";
			watched.length = 0;
			deadline.deadlineMs = 0;
			const wake = await waiting;
			return wake.kind === "signal" ? wake.value : null;
		},
	},
	{
		name: "snapshot.winner",
		run: async (wf) => {
			if (!wf.waitForAnyChild) throw new Error("Missing child selection");
			const child = await wf.startChild("child", request("child"));
			const ids = [child.runId];
			const waiting = wf.waitForAnyChild("pick", ids);
			ids.length = 0;
			const result = await waiting;
			return result.outcome.status === "completed" ? result.outcome.value : result.outcome.status;
		},
	},
	{ name: "snapshot.echo", run: async (wf, input) => wf.step("inspect", "inspect", input) },
	{ name: "snapshot.workflow", run: async (wf) => launch(wf) },
	{ name: "snapshot.activity", run: async (wf) => wf.step("job", "delegate", null) },
];
export const snapshotDefinitions = {
	workflows,
	activities: {
		mutate: async (data: { values: string[] }) => {
			await Promise.resolve();
			const values = data.values.splice(0);
			return { values };
		},
		echo: async (value: unknown, ctx: ActivityContext) => {
			if (!ctx.heartbeat) throw new Error("Missing activity heartbeat");
			ctx.heartbeat();
			return value;
		},
		inspect: async (data: unknown, ctx: ActivityContext) => ({ data, trace: ctx.trace?.parent }),
		delegate: async (_: null, activity: ActivityContext) => launch(activity),
	},
};

export async function checkRunSnapshot(engine: DurableEngine, start: (typeof starts)[number]) {
	try {
		engine.register(snapshotDefinitions);
		if (start === "root" || start === "owner") {
			const options = request("root");
			const pending =
				start === "root" ? engine.startRun(options) : engine.startRunForOwner?.("finished-parent", options);
			reuse(options);
			expect(await pending).toEqual({ created: true, runId: "root" });
		} else {
			await engine.startRun({ workflow: `snapshot.${start}`, runId: "root", input: null });
		}
		if (start === "signal" || start === "wait") {
			const address = { runId: "root", signal: "received", key: "reply", payload: { values: ["submitted"] } };
			const pending = engine.sendSignal(address);
			address.runId = "later";
			address.payload.values[0] = "changed";
			expect(await pending).toBe("delivered");
		}
		expect(await engine.waitForRun("root", AbortSignal.timeout(3000))).toEqual({
			status: "completed",
			value:
				start === "signal" || start === "wait" || start === "deadlines" || start === "step" || start === "waittime"
					? { values: ["submitted"] }
					: { data: { values: ["submitted"] }, trace: "sent" },
		});
		expect(await engine.getRun("later")).toBeUndefined();
	} finally {
		await engine.close();
	}
}

export async function checkRegistration(engine: DurableEngine) {
	const first: WorkflowDefinition = { name: "job", run: (wf) => wf.step("read", "read", null) };
	const update = { workflows: [{ name: "job", run: async () => "changed" }] };
	try {
		let reads = 0;
		engine.register({
			workflows: [first],
			activities: {
				get read() {
					reads++;
					return async () => "original";
				},
			},
		});
		expect(reads).toBe(1);
		const broken = {
			read: async () => "replaced",
			get other(): never {
				throw new Error("cannot load activity");
			},
		};
		expect(() => engine.register({ ...update, activities: broken })).toThrow("cannot load activity");
		for (const key of ["", "a\0b", "\ud800"]) {
			expect(() => engine.register({ ...update, activities: { [key]: async () => null } })).toThrow(
				/activity name/i,
			);
		}
		const invalid = { read: async () => "invalid" };
		Reflect.set(invalid, "read", false);
		expect(() => engine.register({ ...update, activities: invalid })).toThrow(/function/i);
		await engine.startRun({ runId: "preserved", workflow: first.name, input: null });
		expect(await engine.waitForRun("preserved", AbortSignal.timeout(5_000))).toEqual({
			status: "completed",
			value: "original",
		});
	} finally {
		await engine.close();
	}
}
