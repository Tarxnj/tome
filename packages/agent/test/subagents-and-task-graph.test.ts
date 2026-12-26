import { assertPresent, expectPresent } from "../../../test/expect-present.ts";
import { strict as assert } from "node:assert";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@tome/spine/context";
import {
	contentText,
	createModels,
	fauxAssistantMessage,
	fauxProvider,
	fauxText,
	fauxToolCall,
	Type,
	type FauxResponseStep,
	type TranscriptContext,
} from "@tome/ai";
import { describe, expect, it, vi } from "vitest";
import {
	conversationId,
	createRegistry,
	createRuntime,
	createSubagentsExtension,
	SubagentContextState,
	cancelSubagents,
	defineAgent,
	defineTool,
	runTaskGraph,
	TaskGraphContextState,
	validateTaskGraph,
	type AgentRuntime,
	type ToolRegistration,
} from "../src/index.ts";

function makeModels(responses: FauxResponseStep[]) {
	const scripted = fauxProvider();
	scripted.setResponses(responses);
	const models = createModels();
	models.setProvider(scripted.provider);
	return { models, scripted, model: scripted.getModel() };
}

describe("Agent-level subagents and durable task graph", () => {
	it("forks a helper at a stable entry and reuses its history on replay", async () => {
		const { models, model } = makeModels([
			fauxAssistantMessage("shared answer"),
			fauxAssistantMessage("private answer"),
			fauxAssistantMessage("child answer"),
		]);
		const runtime = createRuntime({ models });
		try {
			const parent = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id }, cwd: "/initial" },
			});
			await parent.prompt("shared question");
			const at = expectPresent((await parent.entries({ order: "descending" }, 1)).items[0]).id;
			await parent.prompt("private question");
			const spec = { forkAt: at, input: "own task", idempotencyKey: "fork-one" };
			const first = await parent.spawnSubagent(spec);
			expect(await first.wait()).toMatchObject({ answerText: "child answer", turns: 1 });
			const child = await first.conversation();
			assertPresent(child);
			const transcript = JSON.stringify((await child.entries()).items);
			expect(transcript).toContain("shared answer");
			expect(transcript).not.toContain("private question");
			await child.configure({ cwd: "/changed" });
			const again = await parent.spawnSubagent(spec);
			expect(again.conversationId).toBe(first.conversationId);
			expect((await child.agent()).cwd).toBe("/changed");
			expect(await parent.subagents()).toHaveLength(1);
		} finally {
			await runtime.close();
		}
	});
	it("spawns durable child subagents, inherits model/cwd, tracks lineage, and enforces maxDepth", async () => {
		const { models, model } = makeModels([
			fauxAssistantMessage([fauxText("Child research complete: found 3 findings.")]),
		]);
		const runtime = createRuntime({ models });
		try {
			const parent = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id }, cwd: "/tmp/workspace" },
			});
			await expect(parent.spawnSubagent({ input: "reject", maxDepth: 0 })).rejects.toThrow(/positive integer/);
			const handle = await parent.spawnSubagent({
				role: "researcher",
				input: "Investigate module A",
				maxDepth: 2,
			});

			const result = await handle.wait();
			expect(result.status).toBe("completed");
			expect(result.answerText).toBe("Child research complete: found 3 findings.");
			expect(result.parentConversationId).toBe(parent.id);
			expect(result.depth).toBe(1);

			const childConv = await handle.conversation();
			expect(childConv).toBeDefined();
			assertPresent(childConv);
			const childAgent = await childConv.agent();
			expect(childAgent.model).toEqual({ provider: model.provider, modelId: model.id });
			expect(childAgent.cwd).toBe("/tmp/workspace");

			const recorded = await parent.subagents();
			expect(recorded).toHaveLength(1);
			expect(recorded[0]?.id).toBe(handle.id);
			expect(recorded[0]?.status).toBe("completed");

			await expect(
				childConv.spawnSubagent({
					role: "too-deep",
					input: "Should be blocked",
					maxDepth: 1,
				}),
			).rejects.toThrow(/Maximum subagent nesting depth/);
		} finally {
			await runtime.close();
		}
	});

	it("validates task graph DAGs and rejects missing nodes, self-deps, and cycles", () => {
		expect(() => validateTaskGraph([])).toThrow(/at least one node/);
		expect(() => validateTaskGraph([{ id: " ", input: "x" }])).toThrow(/non-empty/);
		expect(() =>
			validateTaskGraph([
				{ id: "x", input: "x" },
				{ id: "x", input: "y" },
			]),
		).toThrow(/Duplicate/);
		expect(() => validateTaskGraph([{ id: "a", input: "x", dependsOn: ["a"] }])).toThrow(/cannot depend on itself/);
		expect(() => validateTaskGraph([{ id: "a", input: "x", dependsOn: ["missing"] }])).toThrow(/unknown node/);
		expect(() =>
			validateTaskGraph([
				{ id: "a", input: "1", dependsOn: ["b"] },
				{ id: "b", input: "2", dependsOn: ["c"] },
				{ id: "c", input: "3", dependsOn: ["a"] },
			]),
		).toThrow(/dependency cycle/);
		expect(
			validateTaskGraph([
				{ id: "c", input: "3", dependsOn: ["a", "b"] },
				{ id: "a", input: "1" },
				{ id: "b", input: "2", dependsOn: ["a"] },
			]),
		).toEqual(["a", "b", "c"]);
	});

	it("keeps the submitted task and its dependencies independent of later edits in a UI", async () => {
		const { models, model } = makeModels([
			({ messages }) =>
				fauxAssistantMessage(
					messages.some((item) => item.role === "user" && contentText(item.content, "") === "original")
						? "first result"
						: "wrong task",
				),
			fauxAssistantMessage("second result"),
		]);
		const runtime = createRuntime({ models });
		try {
			const parent = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const draft = { id: "first", input: "original" };
			const observed: string[] = [];
			const pending = parent.runTaskGraph(
				[
					draft,
					{
						id: "second",
						dependsOn: ["first"],
						input(deps) {
							const result = expectPresent(deps.first);
							observed.push(result.answerText ?? "");
							Object.assign(result, { answerText: "edited by dependent" });
							return "review";
						},
					},
				],
				{
					id: "check",
					onUpdate(snapshot) {
						const first = snapshot.nodes.first;
						if (first?.status === "completed") Object.assign(first, { answerText: "edited by observer" });
					},
				},
			);
			draft.input = "edited draft";
			const completed = await pending;
			expect(observed).toEqual(["first result"]);
			expect(completed.nodes.first?.answerText).toBe("first result");
			expect((await parent.readState(TaskGraphContextState)).graphs.check?.nodes.first?.answerText).toBe(
				"first result",
			);
		} finally {
			await runtime.close();
		}
	});

	it("executes a parallel DAG task graph, injects dependency outputs, and persists snapshot in parent state", async () => {
		const promptsSeen: string[] = [];
		const prompt = (ctx: TranscriptContext) => {
			const text = ctx.messages
				.filter((message) => message.role === "user")
				.map(({ content }) => contentText(content, ""))
				.join("\n");
			promptsSeen.push(text);
			return text;
		};
		const collect = (ctx: TranscriptContext) => {
			const text = prompt(ctx);
			if (text.includes("Collect metrics")) return fauxAssistantMessage("Metrics: p99=18ms");
			if (text.includes("Audit logs")) return fauxAssistantMessage("Logs: 0 errors");
			throw new Error("Unexpected collection task");
		};
		const { models, model } = makeModels([
			collect,
			collect,
			(ctx) => {
				const text = prompt(ctx);
				const both = text.includes("p99=18ms") && text.includes("0 errors");
				return fauxAssistantMessage(`Synthesized from: ${both ? "both" : "missing"}`);
			},
		]);

		const runtime = createRuntime({ models });
		try {
			const parent = await runtime.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const updates: string[] = [];
			const snapshot = await parent.runTaskGraph(
				[
					{ id: "metrics", title: "Metrics", input: "Collect metrics" },
					{ id: "logs", title: "Logs", input: "Audit logs" },
					{ id: "summary", title: "Summary", dependsOn: ["metrics", "logs"], input: "Write executive summary" },
				],
				{
					id: "release-check",
					maxConcurrency: 2,
					onUpdate: (s) => updates.push(s.status),
				},
			);

			expect(snapshot.status).toBe("completed");
			expect(snapshot.nodes.metrics?.answerText).toBe("Metrics: p99=18ms");
			expect(snapshot.nodes.logs?.answerText).toBe("Logs: 0 errors");
			expect(snapshot.nodes.summary?.answerText).toBe("Synthesized from: both");
			expect(updates.at(-1)).toBe("completed");
			expect(promptsSeen).toHaveLength(3);

			const persisted = await parent.readState(TaskGraphContextState);
			expect(persisted.graphs["release-check"]?.status).toBe("completed");
		} finally {
			await runtime.close();
		}
	});

	it("exposes model-callable subagent and task graph tools via createSubagentsExtension", async () => {
		const scripted = fauxProvider();
		scripted.setResponses([
			fauxAssistantMessage([
				fauxToolCall("spawn_subagent", {
					role: "helper",
					task: "Compute 2+2",
					instructions: "Respond in a word.",
					wait: true,
				}),
			]),
			fauxAssistantMessage([fauxText("4")]),
			fauxAssistantMessage([fauxText("The helper computed 4.")]),
		]);
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();

		const helperBlueprint = defineAgent({
			name: "helper",
			instructions: "Always answer concisely.",
			tools: [
				defineTool({
					name: "noop",
					description: "No-op tool",
					parameters: Type.Object({}),
					async execute() {
						return { output: [{ type: "text", text: "ok" }] };
					},
				}),
			],
		});
		const subExt = createSubagentsExtension({
			runtime: () => runtimeRef,
			roles: { helper: helperBlueprint },
		});
		const registry = createRegistry([subExt]);
		const runtimeRef: AgentRuntime<ToolRegistration> = createRuntime({ models, registry });
		try {
			const conv = await runtimeRef.createConversation({
				agent: { model: { provider: model.provider, modelId: model.id } },
			});
			const res = await conv.prompt("Ask helper for 2+2");
			expect(res.submission.status).toBe("done");
			expect(
				res.answer?.content
					.filter((c) => c.type === "text")
					.map((c) => c.text)
					.join(""),
			).toBe("The helper computed 4.");

			const children = await conv.subagents();
			expect(children).toHaveLength(1);
			expect(children[0]?.role).toBe("helper");
			expect(children[0]?.status).toBe("completed");
		} finally {
			await runtimeRef.close();
		}
	});

	it("skips downstream dependents when an upstream task fails under skipDependents policy", async () => {
		const scripted = fauxProvider();
		scripted.setResponses([
			(ctx) => {
				const text = ctx.messages
					.filter((m) => m.role === "user")
					.map((m) => (typeof m.content === "string" ? m.content : ""))
					.join("\n");
				if (text.includes("Will fail")) {
					return fauxAssistantMessage([], { stopReason: "error", errorMessage: "upstream boom" });
				}
				return fauxAssistantMessage([fauxText("Independent branch ok")]);
			},
			(ctx) => {
				const text = ctx.messages
					.filter((m) => m.role === "user")
					.map((m) => (typeof m.content === "string" ? m.content : ""))
					.join("\n");
				if (text.includes("Will fail")) {
					return fauxAssistantMessage([], { stopReason: "error", errorMessage: "upstream boom" });
				}
				return fauxAssistantMessage([fauxText("Independent branch ok")]);
			},
		]);
		const models = createModels();
		models.setProvider(scripted.provider);
		const model = scripted.getModel();
		const runtime = createRuntime({ models, settings: { retry: { enabled: false } } });
		try {
			const snapshot = await runTaskGraph(
				runtime,
				[
					{ id: "bad", agent: { model: { provider: model.provider, modelId: model.id } }, input: "Will fail" },
					{
						id: "downstream",
						dependsOn: ["bad"],
						agent: { model: { provider: model.provider, modelId: model.id } },
						input: "Needs bad",
					},
					{
						id: "independent",
						agent: { model: { provider: model.provider, modelId: model.id } },
						input: "Runs fine",
					},
				],
				{ failurePolicy: "skipDependents" },
			);
			expect(snapshot.status).toBe("failed");
			expect(snapshot.nodes.bad?.status).toBe("failed");
			expect(snapshot.nodes.downstream?.status).toBe("skipped");
			expect(snapshot.nodes.independent?.status).toBe("completed");
		} finally {
			await runtime.close();
		}
	});

	it("keeps arbitrary node IDs in snapshots and dependency inputs", async () => {
		const { models, model } = makeModels([fauxAssistantMessage("first"), fauxAssistantMessage("second")]);
		const runtime = createRuntime({ models });
		const agent = { model: { provider: model.provider, modelId: model.id } };
		try {
			const result = await runTaskGraph(runtime, [
				{ id: "__proto__", agent, input: "first" },
				{
					id: "constructor",
					agent,
					dependsOn: ["__proto__"],
					input(deps) {
						if (!Object.hasOwn(deps, "__proto__")) throw new Error("Dependency missing");
						return "next";
					},
				},
			]);
			expect(Object.keys(result.nodes)).toEqual(["__proto__", "constructor"]);
			expect(result.status).toBe("completed");
		} finally {
			await runtime.close();
		}
	});

	it("honors cancellation during the initial graph notification", async () => {
		const runtime = createRuntime({ models: createModels() });
		const controller = new AbortController();
		try {
			const result = await runTaskGraph(runtime, [{ id: "first", input: "skip" }], {
				context: withAbortSignal(controller.signal, BACKGROUND_CONTEXT),
				onUpdate: () => controller.abort(),
			});
			expect(result.status).toBe("cancelled");
			expect(result.nodes.first?.startedAt).toBeUndefined();
		} finally {
			await runtime.close();
		}
	});

	it("orders long dependency chains without exhausting the call stack", () => {
		const nodes = Array.from({ length: 15000 }, (_, i) => ({
			id: String(i),
			input: "",
			dependsOn: i ? [String(i - 1)] : [],
		}));
		expect(validateTaskGraph(nodes.toReversed())).toEqual(nodes.map((n) => n.id));
	});

	it("accepts exactly the four-node graphs with a valid dependency order", () => {
		const ids = ["a", "b", "c", "d"];
		for (let mask = 0; mask < 1 << 12; mask++) {
			let bit = 0;
			const nodes = ids.map((id) => ({
				id,
				input: "",
				dependsOn: ids.filter((other) => other !== id && (mask & (1 << bit++)) !== 0),
			}));
			const ready = new Set<string>();
			for (let pass = 0; pass < ids.length; pass++)
				for (const node of nodes) if (node.dependsOn.every((dep) => ready.has(dep))) ready.add(node.id);
			if (ready.size < ids.length) {
				assert.throws(() => validateTaskGraph(nodes), /dependency cycle/);
				continue;
			}
			const order = validateTaskGraph(nodes);
			assert.deepEqual(order.toSorted(), ids);
			for (const { id, dependsOn } of nodes)
				for (const dep of dependsOn) assert.ok(order.indexOf(dep) < order.indexOf(id));
		}
	});
});

it.each(["initial", "dispatch", "final"])("rejects a failed %s graph save before publishing it", async (when) => {
	const { models, model } = makeModels([fauxAssistantMessage("done")]);
	const runtime = createRuntime({ models });
	try {
		const parent = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id } },
		});
		const failure = new Error("graph save failed");
		const updates: string[] = [];
		const update = parent.updateState;
		parent.updateState = (key, write, ctx) =>
			update(
				key,
				(current) => {
					const next = write(current);
					if (key.namespace === TaskGraphContextState.namespace) {
						const saved = next as ReturnType<typeof TaskGraphContextState.initial>;
						const job = saved.graphs.job;
						if (
							when === "initial" ||
							(when === "dispatch" && job?.nodes.child?.status === "running") ||
							job?.status === "completed"
						)
							throw failure;
					}
					return next;
				},
				ctx,
			);
		await expect(
			runTaskGraph(runtime, [{ id: "child", input: "test" }], {
				parentConversation: parent,
				id: "job",
				onUpdate(snapshot) {
					updates.push(snapshot.status);
				},
			}),
		).rejects.toBe(failure);
		expect(updates).not.toContain("completed");
		expect(await parent.subagents()).toHaveLength(when === "final" ? 1 : 0);
	} finally {
		await runtime.close();
	}
});

it("reconciles interrupted children by conversation even when their display IDs match", async () => {
	const { models, model } = makeModels([fauxAssistantMessage("ready")]);
	const runtime = createRuntime({ models });
	try {
		const agent = { model: { provider: model.provider, modelId: model.id } };
		const parent = await runtime.createConversation({ agent });
		const child = await runtime.createConversation({ agent });
		const empty = await runtime.createConversation({ agent });
		await child.prompt("task");
		const ids = [child.id, empty.id, conversationId(999999)];
		await parent.writeState(SubagentContextState, {
			depth: 0,
			children: ids.map((id) => ({
				id: "review",
				conversationId: id,
				depth: 1,
				status: "running" as const,
				createdAt: 0,
			})),
		});
		const result = await parent.subagents();
		expect(result.map((entry) => entry.conversationId)).toEqual(ids);
		expect(result).toMatchObject([
			{ status: "completed", answerText: "ready" },
			{ status: "failed", error: "Subagent finished without producing an assistant response" },
			{ status: "failed", error: "Child conversation missing" },
		]);
		expect((await parent.readState(SubagentContextState)).children).toEqual(result);
	} finally {
		await runtime.close();
	}
});

it.each(["before", "during", "after"])("respects cancellation %s waiting for a child", async (when) => {
	const started = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	const { models, model } = makeModels([
		async (_, options) => {
			options?.signal?.addEventListener("abort", () => finish.resolve(), { once: true });
			started.resolve();
			await finish.promise;
			return fauxAssistantMessage("ready");
		},
	]);
	const runtime = createRuntime({ models });
	try {
		const parent = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id } },
		});
		const child = await parent.spawnSubagent({ input: "start" });
		await started.promise;
		expect(await child.status()).toBe("running");
		const controller = new AbortController();
		const reason = new Error("Stop this task");
		if (when === "before") controller.abort(reason);
		const waiting = child.wait(withAbortSignal(controller.signal, BACKGROUND_CONTEXT));
		if (when === "during") controller.abort(reason);
		if (when === "after") {
			finish.resolve();
			await expect(waiting).resolves.toMatchObject({ status: "completed", answerText: "ready" });
			controller.abort(reason);
			expect(await child.status()).toBe("completed");
		} else {
			await expect(waiting).rejects.toBe(reason);
			finish.resolve();
			await expect(child.wait()).resolves.toMatchObject({ status: "cancelled" });
			expect(await child.status()).toBe("cancelled");
		}
	} finally {
		finish.resolve();
		await runtime.close();
	}
});

it("attempts every owned child on cancellation even when one is unavailable", async () => {
	const { models, model } = makeModels([]);
	const runtime = createRuntime({ models });
	const create = () =>
		runtime.createConversation({ agent: { model: { provider: model.provider, modelId: model.id } } });
	try {
		const parent = await create(),
			first = await create(),
			other = await create(),
			detached = await create();
		await parent.writeState(SubagentContextState, {
			depth: 0,
			children: [first, other, detached].map((child) => ({
				id: String(child.id),
				conversationId: child.id,
				depth: 1,
				status: "running" as const,
				createdAt: 0,
				owned: child !== detached,
			})),
		});
		const failed = new Error("Child unavailable");
		const open = vi.spyOn(runtime, "openConversation").mockRejectedValueOnce(failed);
		const stop = vi.spyOn(other, "abort");
		open.mockResolvedValueOnce(other);
		await expect(cancelSubagents(runtime, parent, "cancel")).rejects.toBe(failed);
		expect(open.mock.calls.map(([id]) => id)).toEqual([first.id, other.id]);
		expect(stop).toHaveBeenCalledOnce();
		const next = new Error("Other unavailable");
		open.mockRejectedValueOnce(failed).mockRejectedValueOnce(next);
		await expect(cancelSubagents(runtime, parent, "cancel")).rejects.toMatchObject({ errors: [failed, next] });
	} finally {
		await runtime.close();
	}
});

it("isolates input construction failures according to the graph policy", async () => {
	const { models, model } = makeModels([fauxAssistantMessage("Recovered")]);
	const runtime = createRuntime({ models });
	const agent = { model: { provider: model.provider, modelId: model.id } };
	const broken = {
		id: "first",
		agent,
		input: () => {
			throw new Error("Missing report");
		},
	};
	const next = { id: "summary", agent, input: [fauxText("Summarize available reports")], dependsOn: ["first"] };
	try {
		await expect(runtime.runTaskGraph([broken], { maxConcurrency: 0 })).rejects.toThrow(/positive integer/);
		await expect(runtime.runTaskGraph([{ ...broken, id: " first" }])).rejects.toThrow(/whitespace/);
		const stopped = await runtime.runTaskGraph([broken, next], { failurePolicy: "failFast" });
		expect(stopped.nodes.first).toMatchObject({ status: "failed", error: "Missing report" });
		expect(stopped.nodes.summary?.status).toBe("cancelled");
		const continued = await runtime.runTaskGraph([broken, next], { failurePolicy: "continue" });
		expect(continued.nodes.summary).toMatchObject({ status: "completed", answerText: "Recovered" });
		expect(continued.status).toBe("failed");
	} finally {
		await runtime.close();
	}
});

it("cancels unscheduled work on a failed model turn even if the remaining node is independent", async () => {
	const { models, model } = makeModels([fauxAssistantMessage([], { stopReason: "error", errorMessage: "Busy" })]);
	const runtime = createRuntime({ models, settings: { retry: { enabled: false } } });
	const agent = { model: { provider: model.provider, modelId: model.id } };
	try {
		const result = await runtime.runTaskGraph(
			[
				{ id: "first", agent, input: "A" },
				{ id: "second", agent, input: "B" },
			],
			{ failurePolicy: "failFast", maxConcurrency: 1 },
		);
		expect(result.nodes.first?.status).toBe("failed");
		expect(result.nodes.second?.status).toBe("cancelled");
		expect(result.nodes.second?.conversationId).toBeUndefined();
	} finally {
		await runtime.close();
	}
});

it("lists completed children and handles repeat and unknown cancellation without changing the answer", async () => {
	const { models, scripted, model } = makeModels([]);
	let runtime: AgentRuntime<ToolRegistration>;
	const subagents = createSubagentsExtension({
		runtime: () => runtime,
		roles: { reader: { instructions: "Read carefully." } },
	});
	runtime = createRuntime({ models, extensions: [subagents] });
	const call = (name: string, args: Parameters<typeof fauxToolCall>[1], id: string) =>
		fauxToolCall(name, args, { id });
	try {
		const parent = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id }, toolExecution: "sequential" },
		});
		scripted.setResponses([
			fauxAssistantMessage([
				call("list_subagents", {}, "before"),
				call("spawn_subagent", { role: "reader", task: "Read", activeTools: [] }, "read"),
			]),
			fauxAssistantMessage("Ready"),
			fauxAssistantMessage("Finished"),
		]);
		const initial = await parent.prompt("Read the document");
		expect(JSON.stringify(initial.messages)).toContain("No subagents spawned");
		const [child] = await parent.subagents();
		assert(child);
		scripted.setResponses([
			fauxAssistantMessage([
				call("list_subagents", {}, "after"),
				call("cancel_subagent", { id: child.id }, "retry"),
				call("cancel_subagent", { id: "absent" }, "missing"),
				call("cancel_subagent", {}, "all"),
				call("wait_subagent", { ids: [child.id], policy: "any" }, "result"),
			]),
			fauxAssistantMessage("Checked"),
		]);
		const followup = await parent.prompt("Check and stop any running children");
		const result = (id: string) => followup.messages.find((m) => m.role === "toolResult" && m.toolCallId === id);
		expect(JSON.stringify(result("after"))).toContain("reader, status=completed");
		expect(JSON.stringify(result("retry"))).toContain("already settled");
		expect(result("missing")).toMatchObject({ isError: true });
		expect(JSON.stringify(result("all"))).toContain("Cancelled 0");
		expect(JSON.stringify(result("result"))).toContain("Ready");
		expect(await parent.subagents()).toEqual([child]);
	} finally {
		await runtime.close();
	}
});

it("requires a non-empty cancellation target and stops only the requested subagent", async () => {
	const entered = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	const { models, model } = makeModels([
		async (_, opts) => {
			opts?.signal?.addEventListener("abort", () => finish.resolve(), { once: true });
			entered.resolve();
			await finish.promise;
			return fauxAssistantMessage("", { stopReason: "aborted", errorMessage: "Stopped" });
		},
		fauxAssistantMessage([
			fauxToolCall("cancel_subagent", { id: "" }, { id: "blank" }),
			fauxToolCall("cancel_subagent", { id: "helper" }, { id: "stop" }),
		]),
		fauxAssistantMessage("Stopped helper"),
	]);
	let runtime: AgentRuntime;
	runtime = createRuntime({ models, extensions: [createSubagentsExtension({ runtime: () => runtime })] });
	try {
		const parent = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id }, toolExecution: "sequential" },
		});
		const child = await parent.spawnSubagent({ id: "helper", input: "Work in parallel." });
		await entered.promise;
		const result = await parent.prompt("Stop the specified task");
		const response = (id: string) => result.messages.find((m) => m.role === "toolResult" && m.toolCallId === id);
		expect(response("blank")).toMatchObject({ isError: true });
		expect(JSON.stringify(response("stop"))).toContain("Cancelled subagent helper.");
		expect((await child.wait()).status).toBe("cancelled");
	} finally {
		finish.resolve();
		await runtime.close();
	}
});

it("refuses ambiguous subagent IDs instead of choosing different conversations for wait and cancel", async () => {
	const actions = ["cancel_subagent", "wait_subagent"];
	const { models, model } = makeModels([
		fauxAssistantMessage(
			actions.map((tool, i) => fauxToolCall(tool, i ? { ids: ["review"] } : { id: "review" }, { id: tool })),
		),
		fauxAssistantMessage("Check the ID."),
	]);
	let runtime: AgentRuntime;
	runtime = createRuntime({ models, extensions: [createSubagentsExtension({ runtime: () => runtime })] });
	try {
		const parent = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id } },
		});
		await parent.writeState(SubagentContextState, {
			depth: 0,
			children: [10, 11].map((id) => ({
				id: "review",
				status: "completed" as const,
				conversationId: conversationId(id),
				depth: 1,
				createdAt: 0,
			})),
		});
		const { messages } = await parent.prompt("Look up the review");
		for (const name of actions) {
			const result = messages.find((m) => m.role === "toolResult" && m.toolCallId === name);
			expect(result).toMatchObject({ isError: true });
			expect(JSON.stringify(result)).toMatch(/ambiguous/i);
		}
	} finally {
		await runtime.close();
	}
});

it("answers a spawn request even when the adapter returns a submission handle before its run ID", async () => {
	const { models, model } = makeModels([
		fauxAssistantMessage([fauxToolCall("spawn_subagent", { task: "Read this" }, { id: "spawn" })]),
		fauxAssistantMessage("Child supplied a report"),
		fauxAssistantMessage("Complete"),
	]);
	let runtime: AgentRuntime;
	runtime = createRuntime({ models, extensions: [createSubagentsExtension({ runtime: () => runtime })] });
	try {
		const parent = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id } },
		});
		const create = runtime.createConversation.bind(runtime);
		vi.spyOn(runtime, "createConversation").mockImplementationOnce(async (...args) => {
			const child = await create(...args);
			const submit = child.submit.bind(child);
			vi.spyOn(child, "submit").mockImplementationOnce(async (...input) => {
				const { runId: _, ...pending } = await submit(...input);
				return pending;
			});
			return child;
		});
		const { messages } = await parent.prompt("Read this together");
		const result = messages.find((m) => m.role === "toolResult" && m.toolCallId === "spawn");
		expect(JSON.stringify(result)).toContain("Child supplied a report");
	} finally {
		await runtime.close();
	}
});

it("preserves a completed child if it finishes between checking its status and cancelling it", async () => {
	const waiting = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const { models, model } = makeModels([
		async () => {
			waiting.resolve();
			await release.promise;
			return fauxAssistantMessage("Task delivered");
		},
		fauxAssistantMessage([fauxToolCall("cancel_subagent", { id: "helper" }, { id: "stop" })]),
		fauxAssistantMessage("Reviewed"),
	]);
	let runtime: AgentRuntime;
	runtime = createRuntime({ models, extensions: [createSubagentsExtension({ runtime: () => runtime })] });
	try {
		const parent = await runtime.createConversation({
			agent: { model: { provider: model.provider, modelId: model.id } },
		});
		const child = await parent.spawnSubagent({ id: "helper", input: "Read this." });
		await waiting.promise;
		const open = runtime.openConversation.bind(runtime);
		let reads = 0;
		vi.spyOn(runtime, "openConversation").mockImplementation(async (id, ctx) => {
			if (id === child.conversationId && ++reads === 2) {
				release.resolve();
				await child.wait();
			}
			return open(id, ctx);
		});
		const { messages } = await parent.prompt("Cancel the task");
		expect(JSON.stringify(messages.find((m) => m.role === "toolResult" && m.toolCallId === "stop"))).toContain(
			"no longer running",
		);
		expect(await child.wait()).toMatchObject({ status: "completed", answerText: "Task delivered" });
	} finally {
		release.resolve();
		await runtime.close();
	}
});
