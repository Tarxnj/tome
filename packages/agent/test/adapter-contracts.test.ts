import { expect, it, onTestFinished, vi } from "vitest";
import { registerEngineConformance, type EngineConformanceRunner } from "../src/conformance/engine-conformance.ts";
import { registerStoreConformance } from "../src/conformance/store-conformance.ts";
import { MemoryConversationStore, InProcessEngine } from "../src/index.ts";

function conformanceCase(name: string, register: (runner: EngineConformanceRunner) => void) {
	const matches: (() => Promise<void>)[] = [];
	register({
		describe: (_, suite) => suite(),
		it: (title, test) => {
			if (title.includes(name)) matches.push(test);
		},
	});
	const [check] = matches;
	if (matches.length !== 1 || !check) throw new Error(`Expected one adapter check for ${name}`);
	return check();
}

function testStore(name: string, alter: (store: MemoryConversationStore) => void) {
	const store = new MemoryConversationStore();
	onTestFinished(() => store.close());
	alter(store);
	return conformanceCase(name, (r) => registerStoreConformance(r, "custom store", (test) => test(store)));
}
function testEngine(name: string, alter: (engine: InProcessEngine) => void) {
	const engine = new InProcessEngine();
	onTestFinished(() => engine.close());
	alter(engine);
	return conformanceCase(name, (r) => registerEngineConformance(r, "custom engine", (test) => test(engine)));
}

it("detects an adapter that ignores a prior write receipt", async () => {
	await expect(
		testStore("first state receipt", (store) => {
			const update = store.updateState.bind(store);
			vi.spyOn(store, "updateState").mockImplementation(async (id, key, fn) => update(id, key, fn));
		}),
	).rejects.toThrow("Repeated mutation");
});

it("detects a store that runs a memo callback before checking its key", async () => {
	await expect(
		testStore("rejects ambiguous keys", (store) => {
			const append = store.appendEntries.bind(store);
			vi.spyOn(store, "appendEntries").mockImplementation(async (id, entries, options) => {
				options?.memo?.makeValue([]);
				return append(id, entries, options);
			});
		}),
	).rejects.toThrow(/invalid memo/);
});

it("detects host state changes made before a conflicting request is rejected", async () => {
	await expect(
		testStore("scopes request IDs", (store) => {
			const admit = store.admitSubmissionWithState.bind(store);
			vi.spyOn(store, "admitSubmissionWithState").mockImplementation(async (id, draft, options, update) => {
				await update(store);
				return admit(id, draft, options, update);
			});
		}),
	).rejects.toMatchObject({ code: "ERR_ASSERTION", actual: 1, expected: 0 });
});

it("flags engines that silently drop activity deadlines", async () => {
	await expect(
		testEngine("invalid step options", (engine) => {
			const register = engine.register.bind(engine);
			vi.spyOn(engine, "register").mockImplementation(({ workflows, activities }) =>
				register({
					workflows: workflows.map((workflow) => ({
						...workflow,
						run(ctx, input) {
							return workflow.run(
								{ ...ctx, step: (key, action, payload) => ctx.step(key, action, payload) },
								input,
							);
						},
					})),
					activities,
				}),
			);
		}),
	).rejects.toMatchObject({ code: "ERR_ASSERTION", actual: { status: "completed", value: 0 } });
});

it("distinguishes cancellation from ordinary timeout wakes for both parent and child", async () => {
	await expect(
		testEngine("cleanup on cancel", (engine) => {
			const register = engine.register.bind(engine);
			vi.spyOn(engine, "register").mockImplementation(({ workflows, activities }) =>
				register({
					workflows: workflows.map((workflow) => ({
						...workflow,
						run(ctx, input) {
							return workflow.run(
								{
									...ctx,
									waitForSignal: async (key, subscriptions, options) => {
										try {
											return await ctx.waitForSignal(key, subscriptions, options);
										} catch (error) {
											if (ctx.signal.aborted) return { kind: "timeout" };
											throw error;
										}
									},
								},
								input,
							);
						},
					})),
					activities,
				}),
			);
		}),
	).rejects.toMatchObject({ code: "ERR_ASSERTION", actual: false, expected: true });
});

it("detects a chained cancellation that resumes the tool instead of stopping it", async () => {
	await expect(
		testEngine("aborts a parked follow-up", (engine) => {
			const cancel = engine.cancelRun.bind(engine);
			vi.spyOn(engine, "cancelRun").mockImplementation(async (id, reason) => {
				if (reason !== "stop follow-up") return cancel(id, reason);
				await engine.sendSignal({ runId: id, signal: "go", key: "k", payload: null });
				await engine.waitForRun(id, AbortSignal.timeout(1500));
				return "settled";
			});
		}),
	).rejects.toMatchObject({ code: "ERR_ASSERTION", actual: false, expected: true });
});

it.each(["updateState", "updateStateWithMemo"] as const)(
	"reports an adapter that calls %s before validating the key",
	async (method) => {
		await expect(
			testStore("rejects ambiguous keys", (store) => {
				vi.spyOn(store, method).mockImplementation(
					async (_id: number, _key: string, update: (value: undefined) => unknown) => {
						update(undefined);
						throw new Error("premature state update");
					},
				);
			}),
		).rejects.toThrow(/invalid retry|invalid memo/);
	},
);

it.each(["rejects ambiguous keys", "scopes request IDs"])(
	"catches early run allocation in the check that %s",
	async (check) => {
		await expect(
			testStore(check, (store) => {
				const admit = store.admitSubmission.bind(store);
				vi.spyOn(store, "admitSubmission").mockImplementation(async (id, draft, options) => {
					options.runIdFactory();
					return admit(id, draft, options);
				});
			}),
		).rejects.toThrow(/unexpected run allocation/);
	},
);

it("preserves an unexpected adapter failure in the deadline report", async () => {
	await expect(
		testEngine("invalid step options", (engine) => {
			const register = engine.register.bind(engine);
			vi.spyOn(engine, "register").mockImplementation(({ workflows, activities }) =>
				register({
					workflows: workflows.map((workflow) => ({
						...workflow,
						run(ctx, input) {
							return workflow.run(
								{
									...ctx,
									step: async () => {
										throw new Error("adapter offline");
									},
								},
								input,
							);
						},
					})),
					activities,
				}),
			);
		}),
	).rejects.toMatchObject({
		code: "ERR_ASSERTION",
		actual: { status: "failed", error: { message: "adapter offline" } },
	});
});

it("ends the conformance check if an adapter accepts cancellation but never acknowledges it", async () => {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
	try {
		const invoked = Promise.withResolvers<void>();
		const check = testEngine("aborts a parked follow-up", (engine) => {
			vi.spyOn(engine, "cancelRun").mockImplementation(async () => {
				invoked.resolve();
				return new Promise<never>(() => {});
			});
		});
		const rejected = expect(check).rejects.toThrow("Chained abort did not finish");
		await invoked.promise;
		await vi.advanceTimersByTimeAsync(2100);
		await rejected;
	} finally {
		vi.useRealTimers();
	}
});
