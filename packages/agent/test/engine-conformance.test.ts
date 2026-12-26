import { describe, expect, it } from "vitest";
import { registerEngineConformance } from "../src/conformance/engine-conformance.ts";
import { InProcessEngine } from "../src/engine/in-process-engine.ts";
import { ReplayTestEngine } from "../src/engine/replay-test-engine.ts";

it.each([InProcessEngine, ReplayTestEngine])(
	"$name notifies once if an observer closes during shutdown",
	async (Engine) => {
		const engine = new Engine();
		let calls = 0;
		let again: Promise<void> | undefined;
		engine.subscribeChanges(() => {
			if (++calls === 1) again = engine.close();
		});
		const first = engine.close();
		await Promise.all([first, again]);
		expect(calls).toBe(1);
		expect(again).toBe(first);
		engine.subscribeChanges(() => {
			calls++;
		})();
		expect(calls).toBe(1);
	},
);

it.each([InProcessEngine, ReplayTestEngine])("$name isolates a failing observer at shutdown", async (Engine) => {
	const errors: unknown[] = [];
	const engine = new Engine({ onError: (error) => errors.push(error) });
	const failure = new Error("observer failed");
	engine.subscribeChanges(() => {
		throw failure;
	});
	let notified = false;
	engine.subscribeChanges(() => {
		notified = true;
	});
	await engine.close();
	expect(notified).toBe(true);
	expect(errors).toEqual([failure]);
});

it.each([InProcessEngine, ReplayTestEngine])("$name rejects registration after shutdown", async (Engine) => {
	const engine = new Engine();
	await engine.close();
	expect(() => engine.register({ workflows: [], activities: {} })).toThrow(/closed/);
});

registerEngineConformance({ describe, it }, "InProcessEngine", async (use) => {
	const engine = new InProcessEngine();
	try {
		await use(engine);
	} finally {
		await engine.close();
	}
});

registerEngineConformance({ describe, it }, "ReplayTestEngine (replay on every step)", async (use) => {
	const engine = new ReplayTestEngine({ replayOnEveryStep: true });
	try {
		await use(engine);
	} finally {
		await engine.close();
	}
});
