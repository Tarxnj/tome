import { createModels, fauxAssistantMessage, fauxToolCall, fauxProvider } from "@tome/ai";
import { onTestFinished, expect, it, vi } from "vitest";
import { expectPresent } from "../../../test/expect-present.ts";
import { createRuntime, SubagentContextState, cancelSubagents } from "../src/index.ts";
import { withAbortSignal, BACKGROUND_CONTEXT } from "@tome/kit/context";

async function family() {
	const models = createModels(),
		provider = fauxProvider();
	models.setProvider(provider.provider);
	const model = provider.getModel();
	provider.setResponses([fauxAssistantMessage("Saved.")]);
	const runtime = createRuntime({ models });
	onTestFinished(() => runtime.close());
	const parent = await runtime.createConversation({
		agent: { model: { provider: model.provider, modelId: model.id } },
	});
	return { provider, parent, runtime };
}

it.each(["parent", "handle"])("cannot cancel newer work through the old %s", async (owner) => {
	const { parent, provider, runtime } = await family();
	const child = await parent.spawnSubagent({ id: "assistant", input: "First task." });
	await child.wait();
	const first = await parent.readState(SubagentContextState);
	expect(first.children[0]?.runId).toBe(child.runId);
	await parent.writeState(SubagentContextState, {
		...first,
		children: first.children.map((record) => ({ ...record, status: "running" as const })),
	});
	const conversation = expectPresent(await child.conversation());
	const ready = Promise.withResolvers<void>(),
		release = Promise.withResolvers<void>();
	const cancelled = vi.fn();
	provider.setResponses([
		async (_, options) => {
			options?.signal?.addEventListener(
				"abort",
				() => {
					cancelled();
					release.resolve();
				},
				{ once: true },
			);
			ready.resolve();
			await release.promise;
			return fauxAssistantMessage("Finished the new task.");
		},
	]);
	const newer = await conversation.submit({ type: "input", content: "Next." });
	try {
		await ready.promise;
		if (owner === "handle") await child.cancel("Stop first");
		else await cancelSubagents(runtime, parent, "Stop first");
		expect(cancelled).not.toHaveBeenCalled();
	} finally {
		release.resolve();
	}
	expect((await newer.wait()).status).toBe("done");
});

it("keeps a child running when the parent lists it during admission", async () => {
	const { parent, provider, runtime } = await family();
	const entering = Promise.withResolvers<void>(),
		admit = Promise.withResolvers<void>(),
		answer = Promise.withResolvers<void>();
	const submit = runtime.store.admitSubmission.bind(runtime.store);
	vi.spyOn(runtime.store, "admitSubmission").mockImplementationOnce(async (...args) => {
		entering.resolve();
		await admit.promise;
		return submit(...args);
	});
	provider.setResponses([
		async () => {
			await answer.promise;
			return fauxAssistantMessage("Finished.");
		},
	]);
	const spawning = parent.spawnSubagent({ input: "Review." });
	try {
		await entering.promise;
		const pending = await parent.subagents();
		admit.resolve();
		const handle = await spawning;
		const active = await parent.subagents();
		expect.soft(pending).toMatchObject([{ conversationId: handle.conversationId, status: "running" }]);
		expect
			.soft(active)
			.toMatchObject([{ status: "running", runId: expectPresent(handle.runId), submissionId: expect.any(Number) }]);
		answer.resolve();
		await handle.wait();
		expect(await parent.subagents()).toMatchObject([{ status: "completed", answerText: "Finished." }]);
	} finally {
		admit.resolve();
		answer.resolve();
	}
});

it("distinguishes an unstarted child from one that finished before its handle was saved", async () => {
	const { runtime, parent, provider } = await family();
	const model = provider.getModel();
	const child = await runtime.createConversation({
		agent: { model: { provider: model.provider, modelId: model.id } },
	});
	await runtime.store.admitSubmission(
		parent.id,
		{ type: "input", content: "Delegate a review." },
		{ now: 1, runIdFactory: () => "delegating" },
	);
	// On recovery the parent can still be running with only the initial child record.
	await parent.writeState(SubagentContextState, {
		depth: 0,
		children: [
			{
				id: "review",
				parentRunId: "delegating",
				conversationId: child.id,
				status: "running",
				depth: 1,
				createdAt: 1,
			},
		],
	});
	expect(await parent.subagents()).toMatchObject([{ status: "running" }]);
	await child.prompt("Check it.");
	expect(await parent.subagents()).toMatchObject([{ status: "completed", answerText: "Saved." }]);
});

it("restores a retried child when its first admission failed", async () => {
	const { parent, provider, runtime } = await family();
	const task = { input: "Review.", idempotencyKey: "review" };
	const offline = new Error("Store offline");
	vi.spyOn(runtime.store, "admitSubmission").mockRejectedValueOnce(offline);
	await expect(parent.spawnSubagent(task)).rejects.toBe(offline);
	const [first] = await parent.subagents();
	expect(first).toMatchObject({ status: "failed", error: offline.message });
	const answer = Promise.withResolvers<void>();
	provider.setResponses([
		async () => {
			await answer.promise;
			return fauxAssistantMessage("Recovered.");
		},
	]);
	try {
		const handle = await parent.spawnSubagent(task);
		expect(handle.conversationId).toBe(first?.conversationId);
		expect(await parent.subagents()).toMatchObject([{ status: "running", runId: expectPresent(handle.runId) }]);
		answer.resolve();
		await handle.wait();
		const [complete] = await parent.subagents();
		expect(complete).toMatchObject({ status: "completed", answerText: "Recovered." });
		expect(complete?.error).toBeUndefined();
		expect(provider.state.callCount).toBe(1);
	} finally {
		answer.resolve();
	}
});

it("does not overwrite an admission with an earlier refresh", async () => {
	const { parent, provider, runtime } = await family();
	const task = { input: "Review.", idempotencyKey: "late" };
	const offline = new Error("Store offline");
	vi.spyOn(runtime.store, "admitSubmission").mockRejectedValueOnce(offline);
	await expect(parent.spawnSubagent(task)).rejects.toBe(offline);
	const [child] = (await parent.readState(SubagentContextState)).children;
	await parent.writeState(SubagentContextState, {
		depth: 0,
		children: [{ ...expectPresent(child), status: "running" }],
	});
	const answer = Promise.withResolvers<void>(),
		refresh = Promise.withResolvers<void>(),
		release = Promise.withResolvers<void>();
	provider.setResponses([
		async () => {
			await answer.promise;
			return fauxAssistantMessage("Recovered.");
		},
	]);
	const reader = expectPresent(await runtime.openConversation(parent.id));
	const save = reader.updateState;
	reader.updateState = async (...args) => {
		refresh.resolve();
		await release.promise;
		return save(...args);
	};
	try {
		const listing = reader.subagents();
		await refresh.promise;
		const handle = await parent.spawnSubagent(task);
		release.resolve();
		expect(await listing).toMatchObject([{ status: "running", runId: handle.runId }]);
		expect(await parent.subagents()).toMatchObject([{ status: "running", runId: handle.runId }]);
		answer.resolve();
		await handle.wait();
	} finally {
		release.resolve();
		answer.resolve();
	}
});

it("keeps an empty child pending only while its original parent run can admit it", async () => {
	const { parent, provider, runtime } = await family();
	const child = await runtime.createConversation();
	const finish = Promise.withResolvers<void>();
	provider.setResponses([
		async () => {
			await finish.promise;
			return fauxAssistantMessage("Done.");
		},
	]);
	const owner = await parent.submit({ type: "input", content: "Delegate." });
	try {
		await parent.writeState(SubagentContextState, {
			depth: 0,
			children: [
				{
					id: "child",
					depth: 1,
					createdAt: 0,
					conversationId: child.id,
					parentRunId: expectPresent(owner.runId),
					status: "running",
				},
			],
		});
		expect(await parent.subagents()).toMatchObject([{ status: "running" }]);
	} finally {
		finish.resolve();
	}
	await parent.waitForIdle();
	expect(await parent.subagents()).toMatchObject([{ status: "failed" }]);
});

it("records a rejected child submission in its parent", async () => {
	const { parent } = await family();
	const failure = new Error("Cannot queue request");
	await expect(
		parent.spawnSubagent({
			input: "Request",
			role: "proof",
			async prepareConversation(chat) {
				vi.spyOn(chat, "submit").mockRejectedValueOnce(failure);
			},
		}),
	).rejects.toBe(failure);
	expect(await parent.subagents()).toMatchObject([{ status: "failed", role: "proof", error: failure.message }]);
});

it.each(["submission ID", "submission ID and result"])(
	"settles the parent if it fails to save the child's %s",
	async (failed) => {
		const { parent, provider, runtime } = await family();
		const ready = Promise.withResolvers<void>(),
			finish = Promise.withResolvers<void>();
		provider.setResponses([
			async () => {
				ready.resolve();
				await finish.promise;
				return fauxAssistantMessage("Parent answer.");
			},
			fauxAssistantMessage("Child answer."),
		]);
		const input = await parent.submit({ type: "input", content: "Delegate." });
		try {
			await ready.promise;
			const failure = new Error("Could not save the submission ID");
			const save = parent.updateState;
			const writes = vi.spyOn(parent, "updateState").mockImplementationOnce(save).mockRejectedValueOnce(failure);
			if (failed === "submission ID and result")
				writes.mockRejectedValueOnce(new Error("Could not save the answer"));
			await expect(parent.spawnSubagent({ input: "Review." })).rejects.toBe(failure);
			const [child] = (await parent.readState(SubagentContextState)).children;
			await expectPresent(await runtime.openConversation(expectPresent(child).conversationId)).waitForIdle();
			finish.resolve();
			await expect.poll(async () => (await input.status()).status).toBe("done");
			const listed = await parent.subagents();
			expect(listed).toMatchObject([
				{ status: "completed", submissionId: expect.any(Number), answerText: "Child answer." },
			]);
			expect((await parent.readState(SubagentContextState)).children).toEqual(listed);
			expect(provider.state.callCount).toBe(2);
		} finally {
			finish.resolve();
		}
	},
);

it("can still withdraw queued child work after a failed admission write", async () => {
	const { parent, provider, runtime } = await family();
	const finish = Promise.withResolvers<void>();
	provider.setResponses([
		async (_, options) => {
			options?.signal?.addEventListener("abort", () => finish.resolve(), { once: true });
			await finish.promise;
			return fauxAssistantMessage("Earlier answer.");
		},
		fauxAssistantMessage("Unexpected second answer."),
	]);
	const failure = new Error("Could not save the submission ID");
	const save = parent.updateState;
	vi.spyOn(parent, "updateState").mockImplementationOnce(save).mockRejectedValueOnce(failure);
	let earlier: Awaited<ReturnType<typeof parent.submit>> | undefined;
	try {
		await expect(
			parent.spawnSubagent({
				input: "Later work.",
				async prepareConversation(chat) {
					earlier = await chat.submit({ type: "input", content: "First." });
				},
			}),
		).rejects.toBe(failure);
		expect(await cancelSubagents(runtime, parent)).toBe(1);
		finish.resolve();
		expect((await expectPresent(earlier).wait()).status).toBe("done");
		const [child] = (await parent.readState(SubagentContextState)).children;
		await expectPresent(await runtime.openConversation(expectPresent(child).conversationId)).waitForIdle();
		expect(provider.state.callCount).toBe(1);
		expect(await parent.subagents()).toMatchObject([
			{ status: "cancelled", submissionId: expect.any(Number), turns: 0 },
		]);
	} finally {
		finish.resolve();
	}
});

it.each(["read", "write"])("recovers a completed child after a failed result %s", async (when) => {
	const { parent, provider } = await family();
	const release = Promise.withResolvers<void>();
	provider.setResponses([
		async () => {
			await release.promise;
			return fauxAssistantMessage("Committed result.");
		},
	]);
	const offline = new Error("Database is temporarily offline");
	const child = await parent.spawnSubagent({
		input: "Read.",
		async prepareConversation(chat) {
			if (when === "read") vi.spyOn(chat, "usage").mockRejectedValueOnce(offline);
		},
	});
	if (when === "write") vi.spyOn(parent, "updateState").mockRejectedValueOnce(offline);
	const waiting = child.wait(withAbortSignal(new AbortController().signal, BACKGROUND_CONTEXT));
	release.resolve();
	await expect(waiting).rejects.toBe(offline);
	expect(await parent.subagents()).toMatchObject([{ status: "completed", answerText: "Committed result." }]);
});

it("returns the current child view after a failed refresh and retries saving it later", async () => {
	const { parent } = await family();
	const child = await parent.spawnSubagent({ input: "Read." });
	await child.wait();
	const state = await parent.readState(SubagentContextState);
	await parent.writeState(SubagentContextState, {
		...state,
		children: state.children.map((record) => ({ ...record, status: "running" as const })),
	});
	vi.spyOn(parent, "updateState").mockRejectedValueOnce(new Error("Write failure"));
	expect(await parent.subagents()).toMatchObject([{ status: "completed", answerText: "Saved." }]);
	expect((await parent.readState(SubagentContextState)).children).toMatchObject([{ status: "running" }]);
	const controller = new AbortController();
	vi.spyOn(parent, "updateState").mockImplementationOnce(async () => {
		controller.abort(new Error("Stopped reading children"));
		throw controller.signal.reason;
	});
	await expect(parent.subagents(withAbortSignal(controller.signal, BACKGROUND_CONTEXT))).rejects.toThrow(
		"Stopped reading children",
	);
	await parent.subagents();
	expect((await parent.readState(SubagentContextState)).children).toMatchObject([{ status: "completed" }]);
});

it("recovers the answer that settled a child even after the conversation is reused", async () => {
	const { parent, provider } = await family();
	const child = await parent.spawnSubagent({ input: "Prepare a proposal." });
	const first = await child.wait();
	const conversation = expectPresent(await child.conversation());
	provider.setResponses([fauxAssistantMessage("Unrelated follow-up.")]);
	await conversation.prompt("Different request.");
	const state = await parent.readState(SubagentContextState);
	await parent.writeState(SubagentContextState, {
		...state,
		children: state.children.map(({ answerText, turns, ...record }) => ({ ...record, status: "running" as const })),
	});
	const [restored] = await parent.subagents();
	expect(restored).toMatchObject({ status: first.status, answerText: first.answerText, turns: first.turns });
});

it.each(["handle", "parent"])("cancels queued child input without aborting a different job via %s", async (target) => {
	const { parent, provider, runtime } = await family();
	const ready = Promise.withResolvers<void>(),
		finish = Promise.withResolvers<void>();
	const cancelled = vi.fn();
	provider.setResponses([
		async (_, opts) => {
			opts?.signal?.addEventListener(
				"abort",
				() => {
					cancelled();
					finish.resolve();
				},
				{ once: true },
			);
			ready.resolve();
			await finish.promise;
			return fauxAssistantMessage("My other job.");
		},
	]);
	try {
		const child = await parent.spawnSubagent({
			input: "Later work.",
			async prepareConversation(chat) {
				await chat.submit({ type: "input", content: "Do something first." });
				await ready.promise;
			},
		});
		expect(child.runId).toBeUndefined();
		if (target === "handle") await child.cancel();
		else await cancelSubagents(runtime, parent);
		expect(cancelled).not.toHaveBeenCalled();
		expect(await child.wait()).toMatchObject({ status: "cancelled", answerText: "" });
	} finally {
		finish.resolve();
	}
});

it.each(["before admission", "before saving the submission ID"])(
	"cancels a delegation %s without stopping the previous job",
	async (phase) => {
		const { parent, provider, runtime } = await family();
		const ready = Promise.withResolvers<void>(),
			finish = Promise.withResolvers<void>(),
			paused = Promise.withResolvers<void>(),
			resume = Promise.withResolvers<void>();
		provider.setResponses([
			async (_, options) => {
				options?.signal?.addEventListener("abort", () => finish.resolve(), { once: true });
				ready.resolve();
				await finish.promise;
				return fauxAssistantMessage("Earlier answer.");
			},
			fauxAssistantMessage("Unexpected delegation."),
		]);
		const pause = async () => {
			paused.resolve();
			await resume.promise;
		};
		if (phase === "before admission") Object.defineProperty(runtime.store, "transaction", { value: undefined });
		const save = parent.updateState;
		let writes = 0;
		parent.updateState = async (...args) => {
			if (++writes === 2 && phase === "before saving the submission ID") await pause();
			return save(...args);
		};
		let earlier: Awaited<ReturnType<typeof parent.submit>> | undefined;
		try {
			const spawning = parent.spawnSubagent({
				input: "Later work.",
				async prepareConversation(chat) {
					earlier = await chat.submit({ type: "input", content: "Do something first." });
					await ready.promise;
					const submit = chat.submit;
					chat.submit = async (...args) => {
						if (phase === "before admission") await pause();
						return submit(...args);
					};
				},
			});
			await paused.promise;
			const cancelling = cancelSubagents(runtime, parent);
			if (phase === "before admission") {
				await new Promise((resolve) => setImmediate(resolve));
				resume.resolve();
			}
			expect(await cancelling).toBe(1);
			resume.resolve();
			const child = await spawning;
			finish.resolve();
			expect.soft((await expectPresent(earlier).wait()).status).toBe("done");
			expect(await child.wait()).toMatchObject({ status: "cancelled", answerText: "", turns: 0 });
			expect(provider.state.callCount).toBe(1);
		} finally {
			finish.resolve();
			resume.resolve();
		}
	},
);

it("reports a queued delegation as running after the earlier job fails and leaves the chat idle", async () => {
	const { parent, provider } = await family();
	const release = Promise.withResolvers<void>();
	provider.setResponses([
		async () => {
			await release.promise;
			return fauxAssistantMessage("", { stopReason: "error", errorMessage: "Cannot complete the earlier job" });
		},
	]);
	const child = await parent.spawnSubagent({
		input: "Later work",
		async prepareConversation(chat) {
			await chat.submit({ type: "input", content: "Earlier work" });
		},
	});
	release.resolve();
	await expectPresent(await child.conversation()).waitForIdle();
	expect(await parent.subagents()).toMatchObject([{ status: "running" }]);
	await expect(child.status()).resolves.toBe("running");
	await child.cancel();
	await expect(child.status()).resolves.toBe("cancelled");
	const cancelled = { status: "cancelled", error: "Cancelled", turns: 0 };
	await expect(child.wait()).resolves.toMatchObject(cancelled);
	expect(await parent.subagents()).toMatchObject([cancelled]);
});

it("waits for the saved outcome after execution stops and before result storage finishes", async () => {
	const { parent } = await family();
	const arrived = Promise.withResolvers<void>(),
		complete = Promise.withResolvers<void>();
	const child = await parent.spawnSubagent({
		input: "Save",
		async prepareConversation(conversation) {
			const usage = conversation.usage;
			conversation.usage = async (context) => {
				arrived.resolve();
				await complete.promise;
				return usage(context);
			};
		},
	});
	await arrived.promise;
	const checking = child.status();
	const controller = new AbortController();
	const detached = child.status(withAbortSignal(controller.signal, BACKGROUND_CONTEXT));
	await new Promise((resolve) => setImmediate(resolve));
	const reason = new Error("Stop checking");
	controller.abort(reason);
	complete.resolve();
	await expect(detached).rejects.toBe(reason);
	await expect(checking).resolves.toBe("completed");
});

it.each(["aborted", "error"] as const)(
	"never attributes the next answer to an earlier %s delegation",
	async (stopReason) => {
		const { parent, provider } = await family();
		provider.setResponses([
			fauxAssistantMessage("Only the first reply", { stopReason, errorMessage: "Interrupted" }),
		]);
		const child = await parent.spawnSubagent({ input: "Summarize my first document." });
		const first = await child.wait();
		const chat = expectPresent(await child.conversation());
		provider.setResponses([fauxAssistantMessage("Private unrelated reply")]);
		await chat.prompt("Second request.");
		const state = await parent.readState(SubagentContextState);
		await parent.writeState(SubagentContextState, {
			...state,
			children: state.children.map(({ answerText, error, turns, ...record }) => ({
				...record,
				status: "running" as const,
			})),
		});
		const [restored] = await parent.subagents();
		expect(restored).toMatchObject({ status: first.status, turns: first.turns });
		expect(restored?.answerText ?? "").toBe(first.answerText);
		expect(restored?.answerText).not.toBe("Private unrelated reply");
	},
);

it("rechecks a queued cancellation after its placement wins the race", async () => {
	const { parent, provider, runtime } = await family();
	const entered = Promise.withResolvers<void>(),
		finish = Promise.withResolvers<void>();
	provider.setResponses([
		async () => {
			entered.resolve();
			await finish.promise;
			return fauxAssistantMessage("Ready.");
		},
		fauxAssistantMessage("Already finished."),
	]);
	try {
		const handle = await parent.spawnSubagent({
			input: "Next task",
			async prepareConversation(child) {
				await child.submit({ type: "input", content: "In progress" });
				await entered.promise;
			},
		});
		expect(handle.runId).toBeUndefined();
		const abort = runtime.store.abortSubmission.bind(runtime.store);
		vi.spyOn(runtime.store, "abortSubmission").mockImplementationOnce(async (...args) => {
			finish.resolve();
			await handle.wait();
			return abort(...args);
		});
		await handle.cancel();
		expect(runtime.store.abortSubmission).toHaveBeenCalledTimes(1);
		expect(await handle.wait()).toMatchObject({ status: "completed", answerText: "Already finished." });
	} finally {
		finish.resolve();
	}
});

it.each(["user request", "custom input", "continue", "reset"])(
	"ends an unanswered turn-limited delegation before a later %s",
	async (next) => {
		const { parent, provider } = await family();
		provider.setResponses([
			fauxAssistantMessage([fauxToolCall("unavailable", {}, { id: "call" })], { stopReason: "toolUse" }),
			fauxAssistantMessage("Private unrelated reply"),
		]);
		const handle = await parent.spawnSubagent({
			input: "Use one turn.",
			async prepareConversation(child) {
				await child.configure({ maxTurns: 1 });
			},
		});
		expect(await handle.wait()).toMatchObject({ status: "failed", turns: 1 });
		const conversation = expectPresent(await handle.conversation());
		if (next === "reset") await conversation.reset("Start fresh.");
		const followup = await conversation.submit(
			next === "continue"
				? { type: "continue" }
				: {
						type: "input",
						...(next === "custom input" && { entry: { kind: "app.message" } }),
						content: "My new request.",
					},
		);
		expect((await followup.wait()).status).toBe("done");
		expect(JSON.stringify((await conversation.context()).messages)).not.toContain(expectPresent(handle.runId));
		const state = await parent.readState(SubagentContextState);
		await parent.writeState(SubagentContextState, {
			...state,
			children: state.children.map(({ turns, answerText, error, ...child }) => ({
				...child,
				status: "running" as const,
			})),
		});
		const [recovered] = await parent.subagents();
		expect.soft(recovered).toMatchObject({ status: "failed", turns: 1 });
		expect(recovered?.answerText).toBeFalsy();
	},
);

it.each(["running", "settled"])("handles placement during a queued abort when the placed job is %s", async (phase) => {
	const { parent, provider, runtime } = await family();
	const started = Promise.withResolvers<void>(),
		first = Promise.withResolvers<void>();
	const placed = Promise.withResolvers<void>(),
		second = Promise.withResolvers<void>();
	provider.setResponses([
		async () => {
			started.resolve();
			await first.promise;
			return fauxAssistantMessage("Finished.");
		},
		async (_, options) => {
			options?.signal?.addEventListener("abort", () => second.resolve(), { once: true });
			placed.resolve();
			await second.promise;
			return fauxAssistantMessage("Next.");
		},
	]);
	try {
		const handle = await parent.spawnSubagent({
			input: "Second",
			async prepareConversation(chat) {
				await chat.submit({ type: "input", content: "First" });
				await started.promise;
			},
		});
		expect(handle.runId).toBeUndefined();
		const abort = runtime.store.abortSubmission.bind(runtime.store);
		vi.spyOn(runtime.store, "abortSubmission").mockImplementationOnce(async (...args) => {
			first.resolve();
			await placed.promise;
			const active = await runtime.store.getActiveRun(handle.conversationId);
			expect(active).toBeDefined();
			expect((await parent.subagents())[0]?.runId).toBe(active?.runId);
			const status = await abort(...args);
			expect(status).toBe("already_placed");
			if (phase === "settled") {
				second.resolve();
				await handle.wait();
			}
			return status;
		});
		const cancelled = await cancelSubagents(runtime, parent);
		expect(cancelled).toBe(phase === "settled" ? 0 : 1);
		expect((await handle.wait()).status).toBe(phase === "settled" ? "completed" : "cancelled");
	} finally {
		first.resolve();
		second.resolve();
	}
});

it("freezes a child request before inherited settings resolve", async () => {
	const { parent, runtime } = await family();
	const request = {
		input: [{ type: "text" as const, text: "Original" }],
		agent: { instructions: "Review the original" },
		metadata: { task: { priority: 1 } },
	};
	const opening = parent.spawnSubagent(request);
	request.input[0] = { type: "text", text: "Modified" };
	request.agent.instructions = "Modified instructions";
	request.metadata.task.priority = 2;
	const child = await opening;
	await child.wait();
	const chat = expectPresent(await child.conversation());
	expect.soft((await chat.agent()).instructions).toBe("Review the original");
	expect.soft((await runtime.store.getConversation(chat.id))?.metadata).toMatchObject({ task: { priority: 1 } });
	expect(JSON.stringify((await chat.entries({}, 10)).items)).toContain("Original");
});

it.each(["missing", "unrelated", "interrupted"])("ignores later answers when the submission is %s", async (kind) => {
	const { runtime, parent, provider } = await family();
	const child = await parent.spawnSubagent({ input: "First." });
	await child.wait();
	const chat = expectPresent(await child.conversation());
	provider.setResponses([fauxAssistantMessage("Unrelated later answer.")]);
	await chat.prompt("Next");
	const other = await runtime.createConversation();
	const state = await parent.readState(SubagentContextState);
	const previous = expectPresent(state.children[0]);
	const saved = expectPresent(await runtime.store.getSubmission(expectPresent(previous.submissionId)));
	await parent.writeState(SubagentContextState, {
		depth: 0,
		children: [
			{
				id: child.id,
				conversationId: child.conversationId,
				submissionId: saved.id,
				depth: 1,
				status: "running",
				createdAt: 0,
			},
		],
	});
	const read = vi.spyOn(runtime.store, "getSubmission");
	if (kind === "interrupted") {
		read.mockResolvedValueOnce({
			...saved,
			status: "unanswered",
			settlement: { status: "unanswered", reason: "interrupted" },
		});
	} else {
		read.mockResolvedValueOnce(kind === "missing" ? undefined : { ...saved, conversationId: other.id });
	}
	const listed = await parent.subagents();
	const error = kind === "interrupted" ? "interrupted" : expect.stringMatching(/submission/i);
	expect(listed).toMatchObject([{ status: "failed", error }]);
	expect(JSON.stringify(listed)).not.toContain("Unrelated");
});
