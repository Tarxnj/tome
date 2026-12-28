import { getEventListeners } from "node:events";
import { assert, describe, expect, it } from "vitest";
import { InMemoryTelemetryContext, NOOP_TELEMETRY_CONTEXT } from "@tome/telemetry";
import {
	type Context,
	type ContextKey,
	awaitWithContext,
	BACKGROUND_CONTEXT,
	TODO_CONTEXT,
	traceIn,
	createContextKey,
	withAbortSignal,
	withCancel,
	withContextValue,
	withoutAbortSignal,
	withTelemetry,
} from "../src/context/index.ts";

describe("invocation contexts", () => {
	it("keeps request values and cancellation while deriving telemetry children", async () => {
		const recorder = new InMemoryTelemetryContext();
		const key = createContextKey<string>("owner");
		const { context: cancelled, cancel } = withCancel(withContextValue(key, "local", BACKGROUND_CONTEXT));
		await recorder.startSpan({ name: "caller" }, async (span) => {
			const context = withTelemetry(span, cancelled);
			cancel("stop");
			expect(cancelled.telemetry).toBe(NOOP_TELEMETRY_CONTEXT);
			expect(withoutAbortSignal(context).telemetry).toBe(span);
			expect(
				await traceIn(
					{ name: "outer" },
					async (child) => {
						expect(child.value(key)).toBe("local");
						expect(child.abortSignal?.reason).toBe("stop");
						return traceIn(
							{ name: "inner" },
							(nested) => {
								nested.telemetry.addLink({ context: child.telemetry });
								return 42;
							},
							child,
						);
					},
					context,
				),
			).toBe(42);
			const [caller, outer, inner] = recorder.getSpans();
			assert(caller && outer && inner);
			expect(outer.parentId).toBe(caller.id);
			expect(inner.parentId).toBe(outer.id);
			expect(inner.links).toEqual([{ context: outer.context, attributes: {} }]);
			expect(context.telemetry).toBe(span);
		});
	});
	it("shares prototype methods without adding own enumerable properties", () => {
		const key = createContextKey<number>("job");
		const first = withContextValue(key, 1, BACKGROUND_CONTEXT);
		const second = withContextValue(key, 2, BACKGROUND_CONTEXT);
		expect(Object.keys(BACKGROUND_CONTEXT)).toEqual([]);
		expect(Object.keys(first)).toEqual([]);
		expect(BACKGROUND_CONTEXT.value).toBe(TODO_CONTEXT.value);
		expect(first.value).toBe(second.value);
		expect(first.toString).toBe(second.toString);
		expect(first.value(key)).toBe(1);
		expect(second.value(key)).toBe(2);
	});
	it("preserves the signal, trace and values of an application-provided context", async () => {
		const recorder = new InMemoryTelemetryContext();
		const account = createContextKey<string>("account");
		const project = createContextKey<number>("project");
		const caller = withContextValue(account, "local", BACKGROUND_CONTEXT);
		await recorder.startSpan({ name: "service" }, async (span) => {
			const client = new AbortController();
			const upstream: Context = {
				abortSignal: client.signal,
				telemetry: span,
				value: (key) => caller.value(key),
				toString: () => "client",
			};
			const request = withContextValue(project, 12, upstream);
			expect(request.value(account)).toBe("local");
			expect(request.value(project)).toBe(12);
			expect(String(request)).toBe("client.WithValue(project)");
			expect(withCancel(upstream).context.telemetry).toBe(span);
			expect(withoutAbortSignal(upstream).telemetry).toBe(span);
			expect(withTelemetry(span, upstream).abortSignal).toBe(client.signal);
			await traceIn({ name: "query" }, (ctx) => ctx.telemetry.addEvent("ready"), request);
			client.abort(new Error("caller disconnected"));
			await expect(awaitWithContext(Promise.resolve(12), request)).rejects.toThrow("caller disconnected");
		});
		expect(recorder.getSpans().map((span) => span.name)).toEqual(["service", "query"]);
	});

	it("keeps long chains of scoped values readable without recursion", () => {
		const actor = createContextKey<string>("actor");
		const page = createContextKey<number>("page");
		const caller = withCancel(withContextValue(actor, "reader", BACKGROUND_CONTEXT));
		let current = caller.context;
		for (let i = 0; i < 20_000; i++) current = withContextValue(page, i, current);
		caller.cancel("closed");
		expect(current.abortSignal?.reason).toBe("closed");
		expect(current.telemetry).toBe(NOOP_TELEMETRY_CONTEXT);
		expect(current.value(actor)).toBe("reader");
		expect(current.value(page)).toBe(19_999);
		expect(current.value(createContextKey("missing"))).toBeUndefined();
		expect(String(current).endsWith(".WithValue(page)")).toBe(true);
	});

	it("captures an abort reason with a single read", async () => {
		let reads = 0;
		const expected = new Error("cancelled");
		class Signal extends AbortSignal {
			override get reason(): unknown {
				return ++reads === 1 ? expected : undefined;
			}
		}
		const controller = new AbortController();
		Object.setPrototypeOf(controller.signal, Signal.prototype);
		controller.abort();
		await expect(
			awaitWithContext(Promise.resolve(1), withAbortSignal(controller.signal, BACKGROUND_CONTEXT)),
		).rejects.toBe(expected);
		expect(reads).toBe(1);
	});
	it("distinguishes equal key descriptions and shadows values without changing a parent", () => {
		const key = createContextKey<string | undefined>("request");
		const other = createContextKey<string>("request");
		const parent = withContextValue(key, "first", BACKGROUND_CONTEXT);
		const child = withContextValue(key, undefined, parent);
		expect(parent.value(key)).toBe("first");
		expect(parent.value(other)).toBeUndefined();
		expect(child.value(key)).toBeUndefined();
		expect(Object.isFrozen(key)).toBe(true);
		expect(String(parent)).toBe("[Context BACKGROUND_CONTEXT].WithValue(request)");
	});

	it("preserves the original promise when no cancellation is configured", async () => {
		const work = Promise.resolve(42);
		expect(awaitWithContext(work, BACKGROUND_CONTEXT)).toBe(work);
		await expect(work).resolves.toBe(42);
	});

	it("removes cancellation listeners before reporting success or failure", async () => {
		const controller = new AbortController();
		const context = withAbortSignal(controller.signal, BACKGROUND_CONTEXT);
		await expect(awaitWithContext(Promise.resolve("ready"), context)).resolves.toBe("ready");
		expect(getEventListeners(controller.signal, "abort")).toEqual([]);
		const failure = new Error("failed work");
		await expect(awaitWithContext(Promise.reject(failure), context)).rejects.toBe(failure);
		expect(getEventListeners(controller.signal, "abort")).toEqual([]);
	});

	it("cancels a waiter while allowing the underlying work to finish", async () => {
		const child = withCancel(BACKGROUND_CONTEXT);
		const work = Promise.withResolvers<number>();
		const waiting = awaitWithContext(work.promise, child.context);
		child.cancel("stop waiting");
		await expect(waiting).rejects.toMatchObject({ name: "AbortError", message: "The operation was aborted" });
		work.resolve(7);
		await expect(work.promise).resolves.toBe(7);
	});

	it("preserves values when cancellation is masked for cleanup", () => {
		const key = createContextKey<number>("job");
		const parent = withCancel(withContextValue(key, 9, BACKGROUND_CONTEXT));
		const sibling = withCancel(parent.context);
		const cleanup = withoutAbortSignal(parent.context);
		parent.cancel("parent stopped");
		expect(sibling.context.abortSignal?.reason).toBe("parent stopped");
		expect(cleanup.abortSignal).toBeUndefined();
		expect(cleanup.value(key)).toBe(9);
	});
});

it("anonymous context keys preserve their values and render an anonymous label", () => {
	const key: ContextKey<number> = { token: Symbol() };
	const value = withContextValue(key, 17, BACKGROUND_CONTEXT);
	expect(value.value(key)).toBe(17);
	expect(String(value)).toBe("[Context BACKGROUND_CONTEXT].WithValue(anonymous)");
	expect(BACKGROUND_CONTEXT.value(key)).toBeUndefined();
});
