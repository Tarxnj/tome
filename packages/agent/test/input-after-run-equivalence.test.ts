import { createModels, fauxAssistantMessage, fauxProvider } from "@tome/ai";
import { describe, expect, it } from "vitest";
import {
	ConversationBusy,
	createRuntime,
	defineExtension,
	MemoryConversationStore,
	ReplayTestEngine,
	ResetEntry,
	type SubmissionHandle,
} from "../src/index.ts";
import { stores } from "./fixtures/conversation-stores.ts";

for (const storeFactory of stores) {
	describe(`input and afterRun equivalence (${storeFactory.name})`, () => {
		it("adds separate content to a custom input entry while preserving explicit model overrides", async () => {
			const scripted = fauxProvider();
			scripted.setResponses([fauxAssistantMessage("body received"), fauxAssistantMessage("override received")]);
			const models = createModels();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();
			const runtime = createRuntime({ models, store: await storeFactory.open(), ownsStore: true });
			try {
				const conv = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id } },
				});
				const custom = await conv.submit({
					type: "input",
					content: "separate body",
					entry: { kind: "app.input", timestamp: 123, data: { channel: "test" } },
				});
				expect((await custom.wait()).status).toBe("done");
				const first = (await conv.entries({ order: "ascending" })).items[0];
				expect(first).toMatchObject({
					kind: "app.input",
					timestamp: 123,
					data: { channel: "test" },
					model: [{ role: "user", content: "separate body", timestamp: 123 }],
				});
				const override = await conv.submit({
					type: "input",
					content: "unused body",
					entry: { kind: "app.override", model: [{ role: "user", content: "explicit model", timestamp: 456 }] },
				});
				expect((await override.wait()).status).toBe("done");
				expect(
					(await conv.context()).messages
						.filter((message) => message.role === "user")
						.map((message) => message.content),
				).toEqual(["separate body", "explicit model"]);
				const displayOnly = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id } },
				});
				const emptyOverride = await displayOnly.submit({
					type: "input",
					content: "unused body",
					entry: { kind: "app.display", model: [] },
				});
				expect((await emptyOverride.wait()).settlement).toMatchObject({
					status: "unanswered",
					reason: "nothing_to_answer",
				});
				expect(scripted.state.callCount).toBe(2);
			} finally {
				await runtime.close();
			}
		});

		it("settles the answer while holding busy admissions and queued follow-ups until afterRun finishes", async () => {
			const entered = Promise.withResolvers<void>();
			const release = Promise.withResolvers<void>();
			const scripted = fauxProvider();
			scripted.setResponses([fauxAssistantMessage("first answer"), fauxAssistantMessage("next answer")]);
			const models = createModels();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();
			let calls = 0;
			const extension = defineExtension({
				name: "after-run",
				hooks: {
					afterRun: async () => {
						if (++calls === 1) {
							entered.resolve();
							await release.promise;
						}
					},
				},
			});
			const store = await storeFactory.open();
			const runtime = createRuntime({ models, store, extensions: [extension], ownsStore: true });
			try {
				const conv = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id } },
				});
				const first = await conv.submit({ type: "input", content: "first" });
				expect((await first.wait()).status).toBe("done");
				await entered.promise;
				expect(await store.getActiveRun(conv.id)).toBeDefined();
				await expect(conv.submit({ type: "input", content: "reject", whenBusy: "reject" })).rejects.toBeInstanceOf(
					ConversationBusy,
				);
				await expect(conv.submit({ type: "continue" })).rejects.toBeInstanceOf(ConversationBusy);
				const follow = await conv.followUp("after");
				expect((await follow.status()).status).toBe("queued");
				expect(scripted.state.callCount).toBe(1);
				release.resolve();
				expect((await follow.wait()).status).toBe("done");
				await conv.waitForIdle();
				expect(await store.getActiveRun(conv.id)).toBeUndefined();
				expect(scripted.state.callCount).toBe(2);
			} finally {
				release.resolve();
				await runtime.close();
			}
		});

		for (const mode of ["one-at-a-time", "all"] as const) {
			it(`hands over both queued input modes in admission order (${mode})`, async () => {
				const entered = Promise.withResolvers<void>();
				const release = Promise.withResolvers<void>();
				const scripted = fauxProvider();
				const requests: unknown[][] = [];
				scripted.setResponses(
					Array.from({ length: 5 }, () => (request) => {
						requests.push(
							request.messages.filter((message) => message.role === "user").map((message) => message.content),
						);
						return fauxAssistantMessage("answer");
					}),
				);
				const models = createModels();
				models.setProvider(scripted.provider);
				const model = scripted.getModel();
				let calls = 0;
				const extension = defineExtension({
					name: "after-run",
					hooks: {
						afterRun: async () => {
							if (++calls === 1) {
								entered.resolve();
								await release.promise;
							}
						},
					},
				});
				const runtime = createRuntime({
					models,
					store: await storeFactory.open(),
					extensions: [extension],
					settings: { steeringMode: mode, followUpMode: mode },
					ownsStore: true,
				});
				try {
					const conv = await runtime.createConversation({
						agent: { model: { provider: model.provider, modelId: model.id } },
					});
					await conv.prompt("first");
					await entered.promise;
					const follow = await conv.followUp("follow-1");
					const steer = await conv.steer("steer-1");
					const steer2 = await conv.steer("steer-2");
					expect((await steer.status()).status).toBe("queued");
					release.resolve();
					await Promise.all([follow.wait(), steer.wait(), steer2.wait()]);
					await conv.waitForIdle();
					expect(requests).toEqual(
						mode === "all"
							? [["first"], ["first", "follow-1", "steer-1", "steer-2"]]
							: [["first"], ["first", "follow-1", "steer-1"], ["first", "follow-1", "steer-1", "steer-2"]],
					);
				} finally {
					release.resolve();
					await runtime.close();
				}
			});
		}

		it("cancels afterRun without changing the settled answer and preserves keep-on-abort inputs", async () => {
			const entered = Promise.withResolvers<void>();
			const release = Promise.withResolvers<void>();
			const scripted = fauxProvider();
			scripted.setResponses([
				fauxAssistantMessage("answered"),
				fauxAssistantMessage("kept"),
				fauxAssistantMessage("resumed"),
			]);
			const models = createModels();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();
			let calls = 0;
			let aborted = false;
			const extension = defineExtension({
				name: "after-run",
				hooks: {
					afterRun: async (_summary, api) => {
						if (++calls !== 1) return;
						api.signal.addEventListener(
							"abort",
							() => {
								aborted = true;
								release.resolve();
							},
							{ once: true },
						);
						entered.resolve();
						await release.promise;
						api.signal.throwIfAborted();
					},
				},
			});
			const store = await storeFactory.open();
			const runtime = createRuntime({ models, store, extensions: [extension], ownsStore: true });
			try {
				const conv = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id } },
				});
				const first = await conv.submit({ type: "input", content: "first" });
				expect((await first.wait()).status).toBe("done");
				await entered.promise;
				const withdrawn = await conv.followUp("withdraw");
				const keep = await conv.submit({ type: "input", content: "keep", whenBusy: "followUp", onAbort: "keep" });
				await conv.abort();
				expect(aborted).toBe(true);
				expect((await first.status()).status).toBe("done");
				expect((await withdrawn.wait()).settlement).toEqual({ status: "unanswered", reason: "aborted" });
				expect((await keep.status()).status).toBe("queued");
				expect(await store.getActiveRun(conv.id)).toBeUndefined();
				await conv.prompt("resume");
				const kept = await keep.wait();
				expect(kept.status, JSON.stringify(kept.settlement)).toBe("done");
				await conv.waitForIdle();
				expect(calls).toBe(3);
			} finally {
				release.resolve();
				await runtime.close();
			}
		});

		it("contains synchronous afterRun errors and releases queued work", async () => {
			const scripted = fauxProvider();
			scripted.setResponses([fauxAssistantMessage("first"), fauxAssistantMessage("second")]);
			const models = createModels();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();
			let calls = 0;
			const reports: unknown[] = [];
			const extension = defineExtension({
				name: "after-run",
				hooks: {
					afterRun() {
						if (++calls === 1) throw new Error("ordinary hook failure");
					},
				},
			});
			const runtime = createRuntime({
				models,
				store: await storeFactory.open(),
				extensions: [extension],
				ownsStore: true,
				onReport: (error) => reports.push(error),
			});
			try {
				const conv = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id } },
				});
				const first = await conv.submit({ type: "input", content: "first" });
				await first.wait();
				const next = await conv.followUp("next");
				const nextResult = await next.wait();
				expect(nextResult.status, JSON.stringify(nextResult.settlement)).toBe("done");
				await conv.waitForIdle();
				expect(calls).toBe(2);
				expect(reports.some((error) => error instanceof Error && error.message === "ordinary hook failure")).toBe(
					true,
				);
			} finally {
				await runtime.close();
			}
		});

		it("does not run afterRun for an unanswered submission", async () => {
			const models = createModels();
			let calls = 0;
			const extension = defineExtension({
				name: "after-run",
				hooks: {
					afterRun() {
						calls++;
					},
				},
			});
			const runtime = createRuntime({
				models,
				store: await storeFactory.open(),
				extensions: [extension],
				ownsStore: true,
			});
			try {
				const conv = await runtime.createConversation();
				const sub = await conv.submit({ type: "input", content: "no model" });
				expect((await sub.wait()).settlement).toMatchObject({ status: "unanswered", reason: "no_model" });
				await conv.waitForIdle();
				expect(calls).toBe(0);
			} finally {
				await runtime.close();
			}
		});

		for (const afterRun of [false, true])
			for (const onYield of [false, true]) {
				it(`settles queued inputs with their own answers (afterRun=${afterRun}, onYield=${onYield})`, async () => {
					const entered = Promise.withResolvers<void>();
					const release = Promise.withResolvers<void>();
					const scripted = fauxProvider();
					scripted.setResponses([
						async () => {
							entered.resolve();
							await release.promise;
							return fauxAssistantMessage("answer first");
						},
						fauxAssistantMessage("answer queued"),
					]);
					const models = createModels();
					models.setProvider(scripted.provider);
					const model = scripted.getModel();
					let yieldCalls = 0;
					let afterCalls = 0;
					const extension = defineExtension({
						name: "boundaries",
						hooks: {
							...(afterRun
								? {
										afterRun() {
											afterCalls++;
										},
									}
								: {}),
							...(onYield
								? {
										onYield() {
											if (++yieldCalls === 1) return { continue: "ignored continuation" };
											return undefined;
										},
									}
								: {}),
						},
					});
					const runtime = createRuntime({
						models,
						store: await storeFactory.open(),
						extensions: [extension],
						ownsStore: true,
					});
					try {
						const conv = await runtime.createConversation({
							agent: { model: { provider: model.provider, modelId: model.id } },
						});
						const first = await conv.submit({ type: "input", content: "first" });
						await entered.promise;
						const queued = await conv.followUp("queued");
						release.resolve();
						const original = await first.wait();
						const following = await queued.wait();
						expect(original.settlement.status).toBe("done");
						expect(following.settlement.status).toBe("done");
						if (original.settlement.status !== "done" || following.settlement.status !== "done")
							throw new Error("Inputs were not answered");
						const originalAnswer = original.settlement.answerEntryId;
						const followingAnswer = following.settlement.answerEntryId;
						expect(originalAnswer).not.toBe(followingAnswer);
						const entries = (await conv.entries({ order: "ascending" })).items;
						expect(entries.find((entry) => entry.id === originalAnswer)?.model?.[0]).toMatchObject({
							content: [{ type: "text", text: "answer first" }],
						});
						expect(entries.find((entry) => entry.id === followingAnswer)?.model?.[0]).toMatchObject({
							content: [{ type: "text", text: "answer queued" }],
						});
						await conv.waitForIdle();
						expect(
							(await conv.context()).messages
								.filter((message) => message.role === "user")
								.map((message) => message.content),
						).toEqual(["first", "queued"]);
						expect(scripted.state.callCount).toBe(2);
						expect(afterCalls).toBe(afterRun ? 2 : 0);
						expect(yieldCalls).toBe(onYield ? 2 : 0);
					} finally {
						release.resolve();
						await runtime.close();
					}
				});
			}

		it("keeps the original submission open for an uncontested onYield continuation", async () => {
			const scripted = fauxProvider();
			scripted.setResponses([fauxAssistantMessage("candidate"), fauxAssistantMessage("final answer")]);
			const models = createModels();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();
			let calls = 0;
			let afterCalls = 0;
			const extension = defineExtension({
				name: "boundaries",
				hooks: {
					onYield() {
						if (++calls === 1) return { continue: "automatic continuation" };
						return undefined;
					},
					afterRun() {
						afterCalls++;
					},
				},
			});
			const runtime = createRuntime({
				models,
				store: await storeFactory.open(),
				extensions: [extension],
				ownsStore: true,
			});
			try {
				const conv = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id } },
				});
				const result = await conv.prompt("first");
				expect(result.answer?.content).toEqual([{ type: "text", text: "final answer" }]);
				await conv.waitForIdle();
				expect(
					(await conv.context()).messages
						.filter((message) => message.role === "user")
						.map((message) => message.content),
				).toEqual(["first", "automatic continuation"]);
				expect(afterCalls).toBe(1);
				expect(scripted.state.callCount).toBe(2);
			} finally {
				await runtime.close();
			}
		});

		it("lets a queued reset win over onYield without undoing the original answer", async () => {
			const entered = Promise.withResolvers<void>();
			const release = Promise.withResolvers<void>();
			const scripted = fauxProvider();
			scripted.setResponses([
				async () => {
					entered.resolve();
					await release.promise;
					return fauxAssistantMessage("original answer");
				},
			]);
			const models = createModels();
			models.setProvider(scripted.provider);
			const model = scripted.getModel();
			const extension = defineExtension({ name: "yield", hooks: { onYield: () => ({ continue: "ignored" }) } });
			const runtime = createRuntime({
				models,
				store: await storeFactory.open(),
				extensions: [extension],
				ownsStore: true,
			});
			try {
				const conv = await runtime.createConversation({
					agent: { model: { provider: model.provider, modelId: model.id } },
				});
				const first = await conv.submit({ type: "input", content: "first" });
				await entered.promise;
				const reset = await conv.submit({
					type: "write",
					entry: {
						kind: ResetEntry.kind,
						head: "self",
						model: [{ role: "user", content: "handoff", timestamp: 1 }],
					},
				});
				release.resolve();
				expect((await first.wait()).status).toBe("done");
				expect((await reset.wait()).status).toBe("done");
				await conv.waitForIdle();
				expect(
					(await conv.context()).messages
						.filter((message) => message.role === "user")
						.map((message) => message.content),
				).toEqual(["handoff"]);
				expect(scripted.state.callCount).toBe(1);
			} finally {
				release.resolve();
				await runtime.close();
			}
		});

		for (const step of ["turn:0:settle", "turn:0:settle:after-run", "turn:0:settle:finish"]) {
			it(`recovers retained settlement and handover after an unacknowledged ${step} activity`, async () => {
				const engine = new ReplayTestEngine();
				const scripted = fauxProvider();
				scripted.setResponses([fauxAssistantMessage("first answer"), fauxAssistantMessage("next answer")]);
				const models = createModels();
				models.setProvider(scripted.provider);
				const model = scripted.getModel();
				let queued: Promise<SubmissionHandle> | undefined;
				let hookCalls = 0;
				const extension = defineExtension({
					name: "after-run",
					hooks: {
						afterRun: async (_summary, api) => {
							hookCalls++;
							if (queued) return;
							const conv = await runtime.openConversation(api.conversationId);
							if (!conv) throw new Error("Conversation missing from afterRun");
							queued = conv.followUp("next", { requestId: "hook-follow" });
							await queued;
						},
					},
				});
				const store = await storeFactory.open();
				const runtime = createRuntime({
					models,
					store,
					engine,
					extensions: [extension],
					ownsStore: true,
					ownsEngine: true,
				});
				try {
					const conv = await runtime.createConversation({
						agent: { model: { provider: model.provider, modelId: model.id } },
					});
					const first = await conv.submit({ type: "input", content: "first" });
					if (first.runId === undefined) throw new Error("Input did not start a run");
					engine.injectCrashAfterActivityOnce(first.runId, step);
					expect((await first.wait()).status).toBe("done");
					await conv.waitForIdle();
					if (queued === undefined) throw new Error("afterRun did not queue a follow-up");
					expect((await (await queued).wait()).status).toBe("done");
					expect(await store.getActiveRun(conv.id)).toBeUndefined();
					expect(scripted.state.callCount).toBe(2);
					expect(hookCalls).toBe(step === "turn:0:settle:after-run" ? 3 : 2);
				} finally {
					await runtime.close();
				}
			});
		}
	});
}

for (const capability of ["supportsRetainedActiveRun", "supportsAtomicContinuations"] as const) {
	it(`reports an unsupported custom store instead of ignoring ${capability}`, async () => {
		const underlying = new MemoryConversationStore();
		const store = new Proxy(underlying, {
			get(target, property) {
				if (property === capability) return undefined;
				const value = Reflect.get(target, property);
				return typeof value === "function" ? value.bind(target) : value;
			},
		});
		const scripted = fauxProvider();
		scripted.setResponses([fauxAssistantMessage("answer")]);
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();
		const extension = defineExtension({
			name: "unsupported-store",
			hooks:
				capability === "supportsRetainedActiveRun" ? { afterRun() {} } : { onYield: () => ({ continue: "again" }) },
		});
		const runtime = createRuntime({ models, store, extensions: [extension], ownsStore: true });
		try {
			const conv = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const result = await conv.prompt("first");
			expect(result.submission.settlement).toMatchObject({
				status: "unanswered",
				reason: "failed",
				error: expect.stringContaining("ConversationStore must support"),
			});
		} finally {
			await runtime.close();
		}
	});
}
