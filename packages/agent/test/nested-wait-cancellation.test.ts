import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall, Type } from "@tome/ai";
import { withAbortSignal } from "@tome/spine/context";
import { describe, expect, it } from "vitest";
import { createRuntime, defineExtension, defineTool, type ToolRegistration } from "../src/index.ts";

async function harness(tools: readonly ToolRegistration[]) {
	const scripted = fauxProvider();
	scripted.setResponses([
		fauxAssistantMessage([fauxToolCall("driver", {}, { id: "outer" })], { stopReason: "toolUse" }),
		fauxAssistantMessage("Done"),
	]);
	const models = createModels();
	models.setProvider(scripted.provider);
	const model = scripted.getModel();
	const runtime = createRuntime({ models, extensions: [defineExtension({ name: "test", tools })] });
	const conversation = await runtime.createConversation({
		agent: { model: { provider: model.provider, modelId: model.id } },
	});
	return { runtime, conversation };
}

describe("Nested call wait cancellation", () => {
	for (const detached of [false, true]) {
		it(`keeps one child alive when ${detached ? "a handle result" : "the first executeTool wait"} is cancelled`, async () => {
			const entered = Promise.withResolvers<void>();
			const release = Promise.withResolvers<void>();
			const reason = new Error("Stop only this wait");
			let executions = 0;
			let abortedWhileRunning = false;
			let firstError: unknown;
			let results: unknown[] = [];
			const child = defineTool({
				name: "child",
				description: "One owned invocation",
				parameters: Type.Object({}),
				callers: ["tools"],
				async execute(_args, api, context) {
					executions++;
					entered.resolve();
					await new Promise<void>((resolve, reject) => {
						release.promise.then(resolve);
						context.abortSignal?.addEventListener("abort", () => reject(context.abortSignal?.reason), {
							once: true,
						});
					});
					abortedWhileRunning = api.signal.aborted || context.abortSignal?.aborted === true;
					return { output: [{ type: "text", text: "once" }] };
				},
			});
			const driver = defineTool({
				name: "driver",
				description: "Several independent waiters",
				parameters: Type.Object({}),
				async execute(_args, api, context) {
					const controller = new AbortController();
					const waitContext = withAbortSignal(controller.signal, context);
					const pending = detached
						? (await api.executeTool("child", {}, waitContext, { key: "one", wait: false })).result(waitContext)
						: api.executeTool("child", {}, waitContext, { key: "one" });
					const caught = pending.catch((error: unknown) => {
						firstError = error;
					});
					await entered.promise;
					const second = api.executeTool("child", {}, context, { key: "one" });
					controller.abort(reason);
					await caught;
					const third = api.executeTool("child", {}, context, { key: "one" });
					release.resolve();
					results = await Promise.all([second, third]);
					results.push(await api.executeTool("child", {}, context, { key: "one" }));
					return {};
				},
			});
			const { runtime, conversation } = await harness([child, driver]);
			try {
				expect((await conversation.prompt("Go")).submission.status).toBe("done");
				expect(firstError).toBe(reason);
				expect(abortedWhileRunning).toBe(false);
				expect(executions).toBe(1);
				expect(results).toHaveLength(3);
				for (const result of results) expect(result).toMatchObject({ isError: false, structuredOutput: "once" });
				expect(results[0]).toEqual(results[1]);
				expect(results[1]).toEqual(results[2]);
			} finally {
				release.resolve();
				await runtime.close();
			}
		});
	}

	for (const detached of [false, true]) {
		it(`rejects an already cancelled ${detached ? "detached admission" : "wait"} before starting a child`, async () => {
			let executions = 0;
			let beforeRejoin = -1;
			let rejected: unknown;
			let rejoined: unknown;
			const reason = new Error("Already cancelled");
			const child = defineTool({
				name: "child",
				description: "Admitted only by a live caller",
				parameters: Type.Object({}),
				async execute() {
					executions++;
					return {};
				},
			});
			const driver = defineTool({
				name: "driver",
				description: "Retries admission with another context",
				parameters: Type.Object({}),
				async execute(_args, api, context) {
					const controller = new AbortController();
					controller.abort(reason);
					try {
						const waitContext = withAbortSignal(controller.signal, context);
						if (detached) await api.executeTool("child", {}, waitContext, { key: "one", wait: false });
						else await api.executeTool("child", {}, waitContext, { key: "one" });
					} catch (error) {
						rejected = error;
					}
					beforeRejoin = executions;
					rejoined = await api.executeTool("child", {}, context, { key: "one" });
					return {};
				},
			});
			const { runtime, conversation } = await harness([child, driver]);
			try {
				await conversation.prompt("Go");
				expect(rejected).toBe(reason);
				expect(beforeRejoin).toBe(0);
				expect(executions).toBe(1);
				expect(rejoined).toMatchObject({ isError: false });
			} finally {
				await runtime.close();
			}
		});
	}
	for (const abortParent of [false, true]) {
		it(`cancels and drains an owned child when the parent ${abortParent ? "is aborted" : "returns"}`, async () => {
			const entered = Promise.withResolvers<void>();
			const cancelling = Promise.withResolvers<void>();
			const cleanup = Promise.withResolvers<void>();
			let parkedCleanups = 0;
			let drained = false;
			let settled = false;
			const child = defineTool({
				name: "child",
				description: "Cleanup must finish before its owner",
				async cancel() {
					parkedCleanups++;
				},
				parameters: Type.Object({}),
				async execute(_args, api) {
					entered.resolve();
					try {
						await new Promise<void>((_resolve, reject) => {
							api.signal.addEventListener("abort", () => reject(api.signal.reason), { once: true });
						});
					} finally {
						cancelling.resolve();
						await cleanup.promise;
						drained = true;
					}
					return {};
				},
			});
			const driver = defineTool({
				name: "driver",
				description: "Owns its detached child",
				parameters: Type.Object({}),
				async execute(_args, api, context) {
					await api.executeTool("child", {}, context, { key: "one", wait: false });
					await entered.promise;
					if (abortParent) {
						await new Promise<void>((_resolve, reject) => {
							api.signal.addEventListener("abort", () => reject(api.signal.reason), { once: true });
						});
					}
					return {};
				},
			});
			const { runtime, conversation } = await harness([child, driver]);
			try {
				const submitted = await conversation.submit({ type: "input", content: "Go" });
				const pending = submitted.wait().then((result) => {
					settled = true;
					return result;
				});
				await entered.promise;
				const abort = abortParent ? conversation.abort("Stop owner") : undefined;
				await cancelling.promise;
				expect(settled).toBe(false);
				expect(drained).toBe(false);
				cleanup.resolve();
				await abort;
				await pending;
				expect(drained).toBe(true);
				expect(parkedCleanups).toBe(0);
			} finally {
				cleanup.resolve();
				await runtime.close();
			}
		});
	}

	it("rejoins one failed child after its original waiter leaves", async () => {
		const entered = Promise.withResolvers<void>();
		const release = Promise.withResolvers<void>();
		let executions = 0;
		let rejected: unknown;
		const results: unknown[] = [];
		const reason = new Error("Only the wait ended");
		const child = defineTool({
			name: "child",
			description: "Fails once after its first waiter leaves",
			parameters: Type.Object({}),
			async execute() {
				executions++;
				entered.resolve();
				await release.promise;
				throw new Error("Child failed");
			},
		});
		const driver = defineTool({
			name: "driver",
			description: "Reads the same terminal failure twice",
			parameters: Type.Object({}),
			async execute(_args, api, context) {
				const controller = new AbortController();
				const first = api
					.executeTool("child", {}, withAbortSignal(controller.signal, context), { key: "one" })
					.catch((error: unknown) => {
						rejected = error;
					});
				await entered.promise;
				controller.abort(reason);
				await first;
				release.resolve();
				results.push(await api.executeTool("child", {}, context, { key: "one" }));
				results.push(await api.executeTool("child", {}, context, { key: "one" }));
				return {};
			},
		});
		const { runtime, conversation } = await harness([child, driver]);
		try {
			await conversation.prompt("Go");
			expect(rejected).toBe(reason);
			expect(executions).toBe(1);
			expect(results).toHaveLength(2);
			expect(results[0]).toEqual(results[1]);
			expect(results[0]).toMatchObject({
				isError: true,
				diagnostics: [{ code: "tool_error", message: "Child failed" }],
			});
		} finally {
			release.resolve();
			await runtime.close();
		}
	});
});
