import { describe, expect, it } from "vitest";
import { registerEngineConformance } from "../src/conformance/engine-conformance.ts";
import { InProcessEngine } from "../src/engine/in-process-engine.ts";
import { ReplayTestEngine } from "../src/engine/replay-test-engine.ts";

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
