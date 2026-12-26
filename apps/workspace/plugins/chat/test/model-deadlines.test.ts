import { createModels, fauxAssistantMessage, fauxProvider } from "@tome/ai";
import type { ActivityContext, StepOptions } from "@tome/agent";
import { AGENT_LOOP_ID } from "@tome/agent/workflows";
import { openNodeSqliteEngine } from "@tome/engine-sqlite/node";
import { afterEach, expect, it, vi } from "vitest";
import { chatEngine, chatModels } from "../server/model-deadlines.js";

const minute = 60_000;
const step = "turn:0:model:1";

afterEach(() => {
	vi.useRealTimers();
});

async function run(
	work: (context: ActivityContext, progress: (runId: string) => void) => Promise<void>,
	{
		workflow = AGENT_LOOP_ID,
		activity = "turn.callModel",
		options,
	}: {
		workflow?: string;
		activity?: string;
		options?: StepOptions;
	} = {},
) {
	vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
	const db = await openNodeSqliteEngine(":memory:", { hostTimers: false, leaseMs: 120 * minute });
	const { engine, progress } = chatEngine(db);
	let calls = 0;
	try {
		engine.register({
			workflows: [{ name: workflow, run: (wf) => wf.step(step, activity, null, options) }],
			activities: {
				[activity]: async (_, ctx) => {
					calls++;
					await work(ctx, progress);
					ctx.signal.throwIfAborted();
					return "finished";
				},
			},
		});
		await engine.startRun({ runId: "chat", workflow, input: null });
		await db.drive();
		expect(calls).toBe(1);
		return await engine.getRun("chat");
	} finally {
		await engine.close();
	}
}

async function providerFetch(api: string, override?: typeof fetch) {
	const registry = createModels();
	const models = chatModels(registry);
	const mock = fauxProvider({ api });
	registry.setProvider(mock.provider);
	let transport: typeof fetch | undefined;
	mock.setResponses([
		(_, options) => {
			transport = options?.fetch;
			return fauxAssistantMessage("Complete");
		},
	]);
	const response = await models
		.streamSimple(mock.getModel(), { messages: [] }, override && { fetch: override })
		.result();
	expect(response.stopReason).toBe("stop");
	return transport;
}

it("keeps caller and SDK transports and sees providers registered after startup", async () => {
	const custom = vi.fn<typeof fetch>();
	expect(await providerFetch("bedrock-converse-stream")).toBeUndefined();
	expect(await providerFetch("openai-completions", custom)).toBe(custom);
	const request = await providerFetch("openai-completions");
	if (!request) throw new Error("Missing HTTP transport");
	const optOut = {
		method: "GET",
		dispatcher: {
			dispatch() {
				throw new Error("Custom proxy refused");
			},
		},
	};
	await expect(request("http://127.0.0.1:0", optOut)).rejects.toMatchObject({
		cause: { message: "Custom proxy refused" },
	});
});

it("fails closed if the host cannot provide its HTTP dispatcher", async () => {
	const request = await providerFetch("openai-completions");
	if (!request) throw new Error("Missing HTTP transport");
	const slots = [1, 2].map((version) => Symbol.for(`undici.globalDispatcher.${version}`));
	const saved = slots.map((slot) => Object.getOwnPropertyDescriptor(globalThis, slot));
	try {
		for (const slot of slots) Reflect.set(globalThis, slot, null);
		await expect(request("http://127.0.0.1:0")).rejects.toMatchObject({
			cause: { message: "The host HTTP dispatcher is unavailable." },
		});
	} finally {
		for (const [index, slot] of slots.entries()) {
			const original = saved[index];
			if (original) Object.defineProperty(globalThis, slot, original);
			else Reflect.deleteProperty(globalThis, slot);
		}
	}
});

it("keeps receiving model output beyond five minutes and refreshes the idle limit", async () => {
	const result = await run(async (ctx, progress) => {
		for (let i = 0; i < 3; i++) {
			await vi.advanceTimersByTimeAsync(6 * minute);
			ctx.signal.throwIfAborted();
			progress(ctx.runId);
		}
	});
	expect(result).toEqual({ status: "completed", value: "finished" });
});

it("stops a silent model even when another run is active", async () => {
	const result = await run(async (_, progress) => {
		await vi.advanceTimersByTimeAsync(6 * minute);
		progress("another-chat");
		await vi.advanceTimersByTimeAsync(4 * minute);
	});
	expect(result).toMatchObject({
		status: "failed",
		error: { message: expect.stringContaining("heartbeat for 600000ms") },
	});
});

it("bounds even a model that keeps streaming forever", async () => {
	const result = await run(async (ctx, progress) => {
		for (let i = 0; i < 12; i++) {
			await vi.advanceTimersByTimeAsync(5 * minute);
			progress(ctx.runId);
		}
	});
	expect(result).toMatchObject({ status: "failed", error: { message: expect.stringContaining("after 3600000ms") } });
});

it.each([{ activity: "tool.exec" }, { workflow: "other" }, { options: { timeoutMs: 125 } }])(
	"keeps the existing deadline for %o",
	async (settings) => {
		const duration = settings.options?.timeoutMs ?? 5 * minute;
		const result = await run(async () => {
			await vi.advanceTimersByTimeAsync(duration);
		}, settings);
		expect(result).toMatchObject({
			status: "failed",
			error: { message: expect.stringContaining(`after ${duration}ms`) },
		});
	},
);
