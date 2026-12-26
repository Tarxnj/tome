import { createModels, fauxProvider, fauxAssistantMessage } from "@tome/ai";
import { BACKGROUND_CONTEXT, withAbortSignal } from "@tome/spine/context";
import { expect, it, vi, onTestFinished } from "vitest";
import { createRuntime, runTaskGraph, TaskGraphContextState } from "../src/index.ts";

function fixture() {
	const models = createModels();
	const provider = fauxProvider();
	models.setProvider(provider.provider);
	const model = provider.getModel();
	const agent = { model: { provider: model.provider, modelId: model.id } };
	const runtime = createRuntime({ models });
	const controller = new AbortController();
	const context = withAbortSignal(controller.signal, BACKGROUND_CONTEXT);
	const start = Promise.withResolvers<void>();
	const end = Promise.withResolvers<void>();
	provider.setResponses([
		async () => {
			start.resolve();
			await end.promise;
			return fauxAssistantMessage("done");
		},
		fauxAssistantMessage("finished"),
	]);
	const create = runtime.createConversation;
	const options = { id: "tasks", context };
	const node = { id: "a", agent, input: "Read instructions." };
	onTestFinished(async () => {
		end.resolve();
		await runtime.close();
	});
	return { runtime, controller, options, node, agent, create, start, end };
}

it("avoids dispatch after cancelling a newly saved node", async () => {
	const { runtime, controller, options, node } = fixture();
	const launch = vi.spyOn(runtime, "createConversation");
	const result = await runTaskGraph(runtime, [node], {
		...options,
		onUpdate(snapshot) {
			if (snapshot.nodes.a?.status === "running") controller.abort();
		},
	});
	expect(launch).not.toHaveBeenCalled();
	expect(result.nodes.a?.status).toBe("cancelled");
});

it.each(["active", "starting", "unavailable"])("sends one cancellation when the child is %s", async (when) => {
	const { runtime, controller, options, node, create, start, end } = fixture();
	const child = await create({ agent: node.agent });
	const abort = vi.spyOn(child, "abort");
	if (when === "unavailable") abort.mockRejectedValue(new Error("child unreachable"));
	else
		abort.mockImplementation(async () => {
			end.resolve();
		});
	vi.spyOn(runtime, "createConversation").mockResolvedValue(child);
	const submit = child.submit;
	const pending = Promise.withResolvers<void>();
	if (when !== "active")
		vi.spyOn(child, "submit").mockImplementation(async (input, context) => {
			const submission = await submit(input, context);
			await pending.promise;
			return submission;
		});
	const graph = runTaskGraph(runtime, [node], options);
	await start.promise;
	if (when === "active") await new Promise((resolve) => setImmediate(resolve));
	controller.abort();
	pending.resolve();
	if (when === "unavailable")
		await expect(graph).rejects.toMatchObject({
			errors: [expect.objectContaining({ message: "child unreachable" })],
		});
	else await expect(graph).resolves.toMatchObject({ nodes: { a: { status: "cancelled" } } });
	expect(abort).toHaveBeenCalledOnce();
});

it("reports both a failed graph checkpoint and an unavailable child without waiting for a lost worker", async () => {
	const { runtime, create, agent, options, node, start, end } = fixture();
	const parent = await create({ agent });
	const child = await create({ agent });
	const checkpoint = new Error("Cannot save the checkpoint");
	const offline = new Error("The worker is offline");
	vi.spyOn(child, "abort").mockRejectedValue(offline);
	vi.spyOn(runtime, "createConversation").mockResolvedValueOnce(child).mockImplementation(create);
	const save = parent.updateState;
	parent.updateState = async (key, update, context) => {
		if (key.namespace === TaskGraphContextState.namespace) {
			const saved = await parent.readState(TaskGraphContextState);
			if (saved.graphs.tasks?.nodes.b?.status === "running") throw checkpoint;
		}
		return save(key, update, context);
	};
	const graph = runTaskGraph(runtime, [node, { ...node, id: "b" }], { ...options, parentConversation: parent });
	const failure = graph.catch((error) => error);
	await start.promise;
	const guard = AbortSignal.timeout(1200);
	try {
		const result = await Promise.race([
			failure,
			new Promise((resolve) => guard.addEventListener("abort", () => resolve("stuck"), { once: true })),
		]);
		expect(result).toMatchObject({ errors: [checkpoint, offline] });
	} finally {
		end.resolve();
		await failure;
	}
});
