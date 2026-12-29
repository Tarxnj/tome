import type { ProviderCache } from "../../providers/server/prompt-cache.js";
import { AsyncLocalStorage } from "node:async_hooks";
import type { Models } from "@tome/ai";
import type { ActivityContext, DurableEngine, WorkflowDefinition } from "@tome/agent";
import { AGENT_LOOP_ID } from "@tome/agent/workflows";
import { sha256Hex } from "../../../src/security.js";

const modelActivity = "turn.callModel";
const minute = 60_000;
const modelDeadlines = { heartbeatTimeoutMs: 10 * minute, timeoutMs: 60 * minute };

// Keep the original receiver for private fields and forward optional operations.
function replaceMethod<T extends object, K extends keyof T>(target: T, name: K, implementation: T[K]): T {
	return new Proxy(target, {
		get(source, key) {
			if (key === name) return implementation;
			const member: unknown = Reflect.get(source, key);
			return typeof member === "function" ? member.bind(source) : member;
		},
	});
}

// Node otherwise cuts off a quiet HTTP response after five minutes. Let the
// model step cancel it first. Delegate to the current pool at dispatch time so
// Node can initialize fetch lazily and the host keeps its proxy and TLS policy.
const modelDispatcher = {
	dispatch(options: object, handler: object): boolean {
		// Undici publishes distinct global dispatchers for its two handler contracts.
		const version = "onRequestStart" in handler ? 2 : 1;
		const target: unknown = Reflect.get(globalThis, Symbol.for(`undici.globalDispatcher.${version}`));
		if (!target || typeof target !== "object" || !("dispatch" in target) || typeof target.dispatch !== "function")
			throw new Error("The host HTTP dispatcher is unavailable.");
		const limit = modelDeadlines.timeoutMs;
		return target.dispatch({ ...options, headersTimeout: limit, bodyTimeout: limit }, handler);
	},
};

const modelFetch: typeof fetch = (input, init) => {
	if (init && "dispatcher" in init) return fetch(input, init);
	const request = { ...init, dispatcher: modelDispatcher };
	return fetch(input, request);
};

export function chatModels(models: Models, cache?: ProviderCache) {
	const source = cache
		? replaceMethod(models, "completeSimple", (model, context, options) => {
				cache.cancel();
				return models.completeSimple(model, context, options);
			})
		: models;
	const stream = cache?.stream ?? models.streamSimple.bind(models);
	return replaceMethod(source, "streamSimple", (model, context, options) => {
		// Bedrock has its own SDK transport and rejects a fetch override.
		if (options?.fetch || model.api === "bedrock-converse-stream") return stream(model, context, options);
		return stream(model, context, { ...options, fetch: modelFetch });
	});
}

function withModelDeadlines(definition: WorkflowDefinition): WorkflowDefinition {
	if (definition.name !== AGENT_LOOP_ID) return definition;
	return {
		...definition,
		// Keep the original workflow's identity sensitive to changes behind this wrapper.
		revision: definition.revision ?? sha256Hex(definition.run.toString()),
		run(wf, input) {
			return definition.run(
				{
					...wf,
					get signal() {
						return wf.signal;
					},
					step(key, name, args, options) {
						return wf.step(key, name, args, name === modelActivity ? { ...modelDeadlines, ...options } : options);
					},
				},
				input,
			);
		},
	};
}

/** Only the active model attempt can report progress, even after a worker loses a lease. */
export function chatEngine(inner: DurableEngine) {
	const running = new AsyncLocalStorage<ActivityContext>();
	const register: DurableEngine["register"] = ({ workflows, activities }) => {
		const handlers = { ...activities };
		const call = handlers[modelActivity];
		if (call) handlers[modelActivity] = (input, context) => running.run(context, () => call(input, context));
		inner.register({ workflows: workflows.map(withModelDeadlines), activities: handlers });
	};

	const engine = replaceMethod(inner, "register", register);
	function progress(runId: string) {
		const context = running.getStore();
		if (context?.runId === runId) context.heartbeat?.();
	}
	return { engine, progress };
}
