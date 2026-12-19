import type { DurableEngine } from "./durable-engine.ts";

/** Creates an engine on demand. The caller chooses when to open it and who closes it. */
export type EngineFactory<Options = void, Engine extends DurableEngine = DurableEngine> = {
	readonly name: string;
	readonly create: (options: Options) => Engine | Promise<Engine>;
};

/** Validate and freeze a named factory without opening the engine. */
export function defineEngineFactory<Options = void, Engine extends DurableEngine = DurableEngine>(
	factory: EngineFactory<Options, Engine>,
): EngineFactory<Options, Engine> {
	if (typeof factory.name !== "string" || !factory.name.trim()) {
		throw new Error("Engine factory name must be a non-empty string");
	}
	if (typeof factory.create !== "function") {
		throw new TypeError("Engine factory must provide create()");
	}
	return Object.freeze({ name: factory.name, create: factory.create.bind(factory) });
}
